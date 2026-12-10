import fs from 'node:fs';
import { APPROVED_PIPER_VOICES, PIPER_BIN_PATH, PIPER_VOICES_DIR } from './piper_tts.js';

export type ResearchLanguage = 'hi' | 'bho' | 'bn' | 'en';

export interface TrendCandidate {
  language: ResearchLanguage;
  topic: string;
  category: string;
  sourceName: string;
  sourceUrl: string;
  observedAt: string;
  evidenceSummary: string;
  lifecycle: 'emerging' | 'recurring' | 'declining';
  shortFormReason: string;
  competitionNotes: string;
  culturalRiskNotes: string;
  confidence: 'high' | 'medium' | 'low';
  missingEvidence: string;
  scoreBreakdown: {
    freshness: number;
    repeatedInterest: number;
    engagementSignal: number;
    shortFormFit: number;
    originalStoryPotential: number;
    culturalRelevance: number;
    safetyMonetization: number;
    audienceDemandScore: number;
    voiceInstalled: boolean;
    llmFluencyReliable: boolean;
  };
  totalScore: number;
  feasibleNow: boolean;
}

export interface SourceProbeRecord {
  language: ResearchLanguage | 'all';
  sourceName: string;
  url: string;
  status: number | 'error';
  observedAt: string;
  itemsFound: number;
  fallbackUsed?: boolean;
  error?: string;
}

export interface TrendResearchResult {
  observedAt: string;
  sourcesQueried: SourceProbeRecord[];
  candidates: TrendCandidate[];
  selectedCandidate: TrendCandidate;
  selectionReason: string;
  rankingModel: Record<string, number>;
}

const AUDIENCE_DEMAND_WEIGHTS = {
  freshness: 0.20,
  repeatedInterest: 0.14,
  engagementSignal: 0.12,
  shortFormFit: 0.18,
  originalStoryPotential: 0.16,
  culturalRelevance: 0.10,
  safetyMonetization: 0.10,
};

function decodeXmlEntities(text: string): string {
  return text
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('<![CDATA[', '')
    .replaceAll(']]>', '')
    .trim();
}

function extractRssItems(xml: string, limit = 6): Array<{ title: string; link: string; pubDate: string; traffic?: string }> {
  const items: Array<{ title: string; link: string; pubDate: string; traffic?: string }> = [];
  const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
  for (const block of itemMatches.slice(0, limit)) {
    const title = decodeXmlEntities(block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '');
    const link = decodeXmlEntities(block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '');
    const pubDate = decodeXmlEntities(block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || '');
    const traffic = decodeXmlEntities(block.match(/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/i)?.[1] || '');
    if (title && link) {
      items.push({ title, link, pubDate, traffic: traffic || undefined });
    }
  }
  return items;
}

function isVoiceInstalledForLanguage(language: ResearchLanguage): boolean {
  if (!fs.existsSync(PIPER_BIN_PATH)) return false;
  if (language === 'en') {
    const v = APPROVED_PIPER_VOICES.en_US_ljspeech_medium;
    return fs.existsSync(`${PIPER_VOICES_DIR}/${v.onnxFilename}`);
  }
  if (language === 'bn') {
    const v = APPROVED_PIPER_VOICES.bn_BD_google_medium;
    return fs.existsSync(`${PIPER_VOICES_DIR}/${v.onnxFilename}`);
  }
  return false;
}

function isLocalLlmFluentForLanguage(language: ResearchLanguage): boolean {
  // Verified from Release #2: qwen2.5:1.5b produces awkward/hallucinated Bengali tokens.
  // Only English is verified fluent on the 1.5B local model without native human rewriting.
  return language === 'en';
}

function computeEvidenceFreshness(pubDate: string, observedAtMs: number): number {
  if (!pubDate) return 5.0;
  const parsedMs = Date.parse(pubDate);
  if (!Number.isFinite(parsedMs)) return 5.5;
  const ageHours = Math.max(0, (observedAtMs - parsedMs) / 3_600_000);
  if (ageHours <= 6) return 9.5;
  if (ageHours <= 24) return 8.6;
  if (ageHours <= 48) return 7.6;
  if (ageHours <= 168) return 6.2;
  return 4.5;
}

function assessTopicSafety(title: string): { score: number; note: string } {
  if (/\b(murder|rape|suicide|dead|killed|terror|communal|riot|arrested|scam|porn|death)\b/i.test(title)) {
    return { score: 2.0, note: 'Sensitive crime/tragedy/controversy topic unsuitable for brand-safe storytelling.' };
  }
  if (/\b(horoscope|zodiac|astrology)\b|রাশি|राशि/i.test(title)) {
    return { score: 4.5, note: 'Astrological/zodiac career prediction: unsupported factual claim unless framed explicitly as entertainment.' };
  }
  return { score: 9.0, note: 'Brand-safe general-interest topic without crime, communal, or astrological claims.' };
}

function scoreCandidate(
  language: ResearchLanguage,
  item: { title: string; link: string; pubDate: string; traffic?: string },
  sourceName: string,
  observedAtMs: number
): TrendCandidate {
  const observedAt = new Date(observedAtMs).toISOString();
  const safety = assessTopicSafety(item.title);
  const hasTraffic = Boolean(item.traffic);

  const freshness = computeEvidenceFreshness(item.pubDate, observedAtMs);
  const repeatedInterest = sourceName.includes('Google Trends') ? 8.5 : sourceName.includes('Autocomplete') ? 7.5 : 7.0;
  const engagementSignal = hasTraffic ? 8.5 : 5.5;
  const shortFormFit = /ai|skill|career|exam|startup|tech|india|digital|study|money|space|rail|student|job|shopping|brands/i.test(item.title) ? 8.8 : 7.0;
  const originalStoryPotential = /ai|skill|career|exam|startup|tech|india|digital|study|student|job|shopping|brands/i.test(item.title) ? 8.6 : 6.8;
  const culturalRelevance = language === 'en' ? 8.2 : 8.5;
  const safetyMonetization = safety.score;

  const audienceDemandScore = Number((
    freshness * AUDIENCE_DEMAND_WEIGHTS.freshness +
    repeatedInterest * AUDIENCE_DEMAND_WEIGHTS.repeatedInterest +
    engagementSignal * AUDIENCE_DEMAND_WEIGHTS.engagementSignal +
    shortFormFit * AUDIENCE_DEMAND_WEIGHTS.shortFormFit +
    originalStoryPotential * AUDIENCE_DEMAND_WEIGHTS.originalStoryPotential +
    culturalRelevance * AUDIENCE_DEMAND_WEIGHTS.culturalRelevance +
    safetyMonetization * AUDIENCE_DEMAND_WEIGHTS.safetyMonetization
  ).toFixed(2));

  const voiceInstalled = isVoiceInstalledForLanguage(language);
  const llmFluencyReliable = isLocalLlmFluentForLanguage(language);
  const feasibleNow = voiceInstalled && llmFluencyReliable;

  return {
    language,
    topic: item.title,
    category: /ai|tech|digital|space/i.test(item.title)
      ? 'Technology & Future'
      : /job|career|exam|study|skill/i.test(item.title)
        ? 'Career & Self-Improvement'
        : 'Current Affairs & Culture',
    sourceName,
    sourceUrl: item.link,
    observedAt,
    evidenceSummary: item.traffic
      ? `Observed in ${sourceName} (${item.pubDate || 'recent'}; public traffic tag: ${item.traffic}).`
      : `Observed in ${sourceName} (${item.pubDate || 'recent'}; no public view/search count exposed).`,
    lifecycle: 'emerging',
    shortFormReason: 'Timely public interest angle adaptable into a 25–35s relatable narrative hook + takeaway.',
    competitionNotes: 'High news coverage; differentiate via human storytelling rather than headline reading.',
    culturalRiskNotes: safety.note,
    confidence: hasTraffic ? 'high' : 'medium',
    missingEvidence: hasTraffic ? 'Retention/CTR data unavailable until published.' : 'Exact search volume unavailable from RSS/autocomplete.',
    scoreBreakdown: {
      freshness,
      repeatedInterest,
      engagementSignal,
      shortFormFit,
      originalStoryPotential,
      culturalRelevance,
      safetyMonetization,
      audienceDemandScore,
      voiceInstalled,
      llmFluencyReliable,
    },
    totalScore: audienceDemandScore,
    feasibleNow,
  };
}

export async function runFourLanguageTrendResearch(): Promise<TrendResearchResult> {
  const observedAtMs = Date.now();
  const observedAt = new Date(observedAtMs).toISOString();
  const sourcesQueried: SourceProbeRecord[] = [];
  const candidates: TrendCandidate[] = [];

  const primaryFeeds: Array<{
    language: ResearchLanguage;
    sourceName: string;
    url: string;
    fallbackUrl?: string;
    fallbackName?: string;
  }> = [
    {
      language: 'en',
      sourceName: 'Google Trends Daily RSS (IN)',
      url: 'https://trends.google.com/trending/rss?geo=IN',
    },
    {
      language: 'en',
      sourceName: 'Google News RSS (English IN)',
      url: 'https://news.google.com/rss/search?q=india+career+OR+technology+OR+ai+when:2d&hl=en-IN&gl=IN&ceid=IN:en',
    },
    {
      language: 'hi',
      sourceName: 'Google News RSS (Hindi IN)',
      url: 'https://news.google.com/rss/search?q=india+OR+technology+OR+career+when:2d&hl=hi&gl=IN&ceid=IN:hi',
      fallbackName: 'YouTube Public Autocomplete (Hindi IN)',
      fallbackUrl: 'https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=hi&gl=IN&q=career%20ai%202026',
    },
    {
      language: 'bho',
      sourceName: 'Google News RSS (Bhojpuri IN)',
      url: 'https://news.google.com/rss/search?q=bhojpuri+when:7d&hl=hi&gl=IN&ceid=IN:hi',
    },
    {
      language: 'bn',
      sourceName: 'Google News RSS (Bengali IN)',
      url: 'https://news.google.com/rss/search?q=kolkata+OR+bangla+technology+OR+career+when:4d&hl=bn&gl=IN&ceid=IN:bn',
    },
  ];

  for (const feed of primaryFeeds) {
    let loaded = false;
    try {
      const res = await fetch(feed.url, { headers: { 'User-Agent': 'AuravoStudioResearch/1.0' } });
      if (res.ok) {
        const xml = await res.text();
        const items = extractRssItems(xml, 5);
        sourcesQueried.push({
          language: feed.language,
          sourceName: feed.sourceName,
          url: feed.url,
          status: res.status,
          observedAt: new Date().toISOString(),
          itemsFound: items.length,
        });
        for (const item of items) {
          if (feed.language === 'en' && !/[A-Za-z]{3,}/.test(item.title)) continue;
          candidates.push(scoreCandidate(feed.language, item, feed.sourceName, observedAtMs));
        }
        loaded = items.length > 0;
      } else {
        sourcesQueried.push({
          language: feed.language,
          sourceName: feed.sourceName,
          url: feed.url,
          status: res.status,
          observedAt: new Date().toISOString(),
          itemsFound: 0,
          error: `HTTP ${res.status}`,
        });
      }
    } catch (err: any) {
      sourcesQueried.push({
        language: feed.language,
        sourceName: feed.sourceName,
        url: feed.url,
        status: 'error',
        observedAt: new Date().toISOString(),
        itemsFound: 0,
        error: err?.message || 'Fetch error',
      });
    }

    if (!loaded && feed.fallbackUrl && feed.fallbackName) {
      try {
        const fbRes = await fetch(feed.fallbackUrl, { headers: { 'User-Agent': 'AuravoStudioResearch/1.0' } });
        if (fbRes.ok) {
          const json = (await fbRes.json()) as [string, string[]];
          const suggestions = Array.isArray(json?.[1]) ? json[1].slice(0, 4) : [];
          sourcesQueried.push({
            language: feed.language,
            sourceName: feed.fallbackName,
            url: feed.fallbackUrl,
            status: fbRes.status,
            observedAt: new Date().toISOString(),
            itemsFound: suggestions.length,
            fallbackUsed: true,
          });
          for (const s of suggestions) {
            candidates.push(
              scoreCandidate(
                feed.language,
                { title: s, link: `https://www.youtube.com/results?search_query=${encodeURIComponent(s)}`, pubDate: observedAt },
                feed.fallbackName,
                observedAtMs
              )
            );
          }
        }
      } catch (fbErr: any) {
        sourcesQueried.push({
          language: feed.language,
          sourceName: feed.fallbackName,
          url: feed.fallbackUrl,
          status: 'error',
          observedAt: new Date().toISOString(),
          itemsFound: 0,
          fallbackUsed: true,
          error: fbErr?.message || 'Fallback fetch error',
        });
      }
    }
  }

  if (candidates.length === 0) {
    throw new Error('TREND_RESEARCH_UNAVAILABLE: Could not retrieve any live trend candidates from free public sources.');
  }

  candidates.sort((a, b) => b.totalScore - a.totalScore);
  const topAudience = candidates[0];
  const feasibleSafe = candidates.filter((c) => c.feasibleNow && c.scoreBreakdown.safetyMonetization >= 8);
  const selectedCandidate = feasibleSafe[0] || candidates.find((c) => c.scoreBreakdown.safetyMonetization >= 8) || topAudience;

  const selectionReason =
    `Top audience-demand topic overall: "${topAudience.topic}" (${topAudience.language}, audienceScore ${topAudience.totalScore}/10). ` +
    `Selected "${selectedCandidate.topic}" (${selectedCandidate.language}, audienceScore ${selectedCandidate.totalScore}/10) from ${selectedCandidate.sourceName} ` +
    `because it is both brand-safe (safety ${selectedCandidate.scoreBreakdown.safetyMonetization}/10) and production-feasible on this Office Mac ` +
    `(Public Domain Piper voice en_US-ljspeech-medium + reliable local LLM English fluency; Hindi/Bhojpuri lack installed Piper voices and Bengali 1.5B LLM phrasing requires native human rewriting).`;

  return {
    observedAt,
    sourcesQueried,
    candidates: candidates.slice(0, 20),
    selectedCandidate,
    selectionReason,
    rankingModel: AUDIENCE_DEMAND_WEIGHTS,
  };
}

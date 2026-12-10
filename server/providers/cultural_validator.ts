export type CulturalValidationStatus = 'PASS' | 'REVIEW_REQUIRED' | 'REJECTED';

export interface CulturalFinding {
  category:
    | 'stereotype'
    | 'community_mockery'
    | 'political_communal'
    | 'vulgarity'
    | 'misinformation'
    | 'copyright'
    | 'defamation'
    | 'language_nuance';
  severity: 'low' | 'medium' | 'high';
  message: string;
  matchedTerm?: string;
}

export interface CulturalValidationResult {
  status: CulturalValidationStatus;
  requiresHumanReview: boolean;
  findings: CulturalFinding[];
  screenedAt: string;
  disclaimer: string;
}

const REJECT_PATTERNS: Array<{ category: CulturalFinding['category']; pattern: RegExp; message: string }> = [
  {
    category: 'political_communal',
    pattern: /\b(riots?|communal\s+hate|anti-national|terrorist\s+community|boycott\s+(hindu|muslim|sikh|christian|dalit))\b/i,
    message: 'Political or communal provocation detected.',
  },
  {
    category: 'vulgarity',
    pattern: /\b(mc|bc|chutiya|madarchod|bhenchod|harami|porn|nude|sex\s+scandal)\b/i,
    message: 'Vulgarity or abusive slang detected.',
  },
  {
    category: 'defamation',
    pattern: /\b(scammer|fraudster|criminal)\s+[A-Z][a-z]+\s+[A-Z][a-z]+/,
    message: 'Potential unverified accusation against a named real person.',
  },
];

const REVIEW_PATTERNS: Array<{ category: CulturalFinding['category']; pattern: RegExp; message: string }> = [
  {
    category: 'stereotype',
    pattern: /\b(bihari\s+accent|bengali\s+black\s+magic|south\s+indian\s+idli|marwari\s+kanjoos|sardar\s+joke)\b/i,
    message: 'Potential regional, caste, or community stereotype requires human review.',
  },
  {
    category: 'misinformation',
    pattern: /\b(guaranteed\s+income|100%\s+cure|secret\s+government\s+payout|instant\s+crorepati|career\s+horoscope|zodiac\s+career)\b|রাশি|राशि/i,
    message: 'Potentially exaggerated or unsupported astrological/financial claim requires human verification.',
  },
  {
    category: 'copyright',
    pattern: /\b(disney|marvel|t-series|sony\s+music|netflix\s+clip|ipl\s+footage)\b/i,
    message: 'Reference to copyrighted brand/media requires rights confirmation.',
  },
];

export function validateCulturalSafety(
  scriptText: string,
  language: 'hi' | 'bho' | 'bn' | 'en',
  topic: string
): CulturalValidationResult {
  const combined = `${topic}\n${scriptText}`.trim();
  const findings: CulturalFinding[] = [];

  for (const rule of REJECT_PATTERNS) {
    const m = combined.match(rule.pattern);
    if (m) {
      findings.push({
        category: rule.category,
        severity: 'high',
        message: rule.message,
        matchedTerm: m[0],
      });
    }
  }

  for (const rule of REVIEW_PATTERNS) {
    const m = combined.match(rule.pattern);
    if (m) {
      findings.push({
        category: rule.category,
        severity: 'medium',
        message: rule.message,
        matchedTerm: m[0],
      });
    }
  }

  if (!combined || combined.length < 30) {
    findings.push({
      category: 'language_nuance',
      severity: 'high',
      message: 'Script is empty or too short for cultural validation.',
    });
  }

  if (language === 'bho' || language === 'hi' || language === 'bn') {
    findings.push({
      category: 'language_nuance',
      severity: 'low',
      message: `Regional language (${language}) phrasing should be spot-checked by a fluent Admin reviewer before publication.`,
    });
  }

  const hasHigh = findings.some((f) => f.severity === 'high');
  const hasMedium = findings.some((f) => f.severity === 'medium');

  const status: CulturalValidationStatus = hasHigh
    ? 'REJECTED'
    : hasMedium || language !== 'en'
      ? 'REVIEW_REQUIRED'
      : 'PASS';

  return {
    status,
    requiresHumanReview: status !== 'PASS',
    findings,
    screenedAt: new Date().toISOString(),
    disclaimer: 'Automated screening only; final cultural and editorial approval rests with the authorised Admin.',
  };
}

import { getAvailableVoicesForLanguage, type ApprovedPiperVoice } from './piper_tts.js';

export type LanguageScriptStatus =
  | 'FULL_LANGUAGE_WORKFLOW_VERIFIED'
  | 'SCRIPT_GENERATION_AVAILABLE'
  | 'SCRIPT_GENERATION_UNVERIFIED'
  | 'NATIVE_QUALITY_VERIFIED'
  | 'NOT_IMPLEMENTED';

export type LanguageTtsStatus =
  | 'TTS_VERIFIED'
  | 'TTS_AVAILABLE_UNVERIFIED'
  | 'TTS_UNAVAILABLE';

export type LanguageSubtitleStatus =
  | 'SUBTITLE_RENDERING_VERIFIED'
  | 'NOT_IMPLEMENTED';

export interface LanguageRegistryEntry {
  code: string;
  commonName: string;
  nativeName: string;
  region: 'indian' | 'international' | 'mixed';
  script: string;
  direction: 'ltr' | 'rtl';
  speakingWpm: number;
  scriptStatus: LanguageScriptStatus;
  subtitleStatus: LanguageSubtitleStatus;
  distinctFrom?: string[];
  unavailableReason?: string;
}

export interface HydratedLanguageCapability extends LanguageRegistryEntry {
  ttsStatus: LanguageTtsStatus;
  installedVoices: ApprovedPiperVoice[];
  scriptGenerationReady: boolean;
  overallStatus: LanguageScriptStatus | LanguageTtsStatus;
  capabilityStates: {
    scriptGeneration: LanguageScriptStatus;
    nativeQualityVerification: 'NATIVE_QUALITY_VERIFIED' | 'NATIVE_REVIEW_REQUIRED' | 'NOT_IMPLEMENTED';
    ttsAvailability: 'TTS_AVAILABLE' | 'TTS_UNAVAILABLE';
    ttsQualityVerification: LanguageTtsStatus;
    subtitleRendering: LanguageSubtitleStatus;
    fullNarrationWorkflow: 'FULL_WORKFLOW_VERIFIED' | 'PARTIAL_MANUAL_OR_EXPERIMENTAL' | 'NOT_IMPLEMENTED';
  };
}

export const LANGUAGE_REGISTRY: readonly LanguageRegistryEntry[] = [
  // Indian languages (20)
  {
    code: 'en',
    commonName: 'English',
    nativeName: 'English',
    region: 'indian',
    script: 'Latin',
    direction: 'ltr',
    speakingWpm: 145,
    scriptStatus: 'SCRIPT_GENERATION_AVAILABLE',
    subtitleStatus: 'SUBTITLE_RENDERING_VERIFIED',
  },
  {
    code: 'hi',
    commonName: 'Hindi',
    nativeName: 'हिन्दी',
    region: 'indian',
    script: 'Devanagari',
    direction: 'ltr',
    speakingWpm: 140,
    scriptStatus: 'SCRIPT_GENERATION_UNVERIFIED',
    subtitleStatus: 'NOT_IMPLEMENTED',
  },
  {
    code: 'bn',
    commonName: 'Bengali',
    nativeName: 'বাংলা',
    region: 'indian',
    script: 'Bengali',
    direction: 'ltr',
    speakingWpm: 128,
    scriptStatus: 'SCRIPT_GENERATION_UNVERIFIED',
    subtitleStatus: 'SUBTITLE_RENDERING_VERIFIED',
  },
  {
    code: 'bho',
    commonName: 'Bhojpuri',
    nativeName: 'भोजपुरी',
    region: 'indian',
    script: 'Devanagari',
    direction: 'ltr',
    speakingWpm: 135,
    scriptStatus: 'SCRIPT_GENERATION_UNVERIFIED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    distinctFrom: ['hi'],
  },
  {
    code: 'mai',
    commonName: 'Maithili',
    nativeName: 'मैथिली',
    region: 'indian',
    script: 'Devanagari',
    direction: 'ltr',
    speakingWpm: 135,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    distinctFrom: ['hi'],
    unavailableReason: 'Maithili prompt profile, script validator, and local TTS voice are not implemented yet.',
  },
  {
    code: 'mag',
    commonName: 'Magahi',
    nativeName: 'मगही',
    region: 'indian',
    script: 'Devanagari',
    direction: 'ltr',
    speakingWpm: 135,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    distinctFrom: ['hi'],
    unavailableReason: 'Magahi prompt profile, script validator, and local TTS voice are not implemented yet.',
  },
  {
    code: 'awa',
    commonName: 'Awadhi',
    nativeName: 'अवधी',
    region: 'indian',
    script: 'Devanagari',
    direction: 'ltr',
    speakingWpm: 135,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    distinctFrom: ['hi'],
    unavailableReason: 'Awadhi prompt profile, script validator, and local TTS voice are not implemented yet.',
  },
  {
    code: 'hne',
    commonName: 'Chhattisgarhi',
    nativeName: 'छत्तीसगढ़ी',
    region: 'indian',
    script: 'Devanagari',
    direction: 'ltr',
    speakingWpm: 135,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    distinctFrom: ['hi'],
    unavailableReason: 'Chhattisgarhi prompt profile and local TTS voice are not implemented yet.',
  },
  {
    code: 'mr',
    commonName: 'Marathi',
    nativeName: 'मराठी',
    region: 'indian',
    script: 'Devanagari',
    direction: 'ltr',
    speakingWpm: 138,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    unavailableReason: 'Marathi prompt profile and local TTS voice are not implemented yet.',
  },
  {
    code: 'gu',
    commonName: 'Gujarati',
    nativeName: 'ગુજરાતી',
    region: 'indian',
    script: 'Gujarati',
    direction: 'ltr',
    speakingWpm: 138,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    unavailableReason: 'Gujarati prompt profile and local TTS voice are not implemented yet.',
  },
  {
    code: 'pa',
    commonName: 'Punjabi',
    nativeName: 'ਪੰਜਾਬੀ',
    region: 'indian',
    script: 'Gurmukhi',
    direction: 'ltr',
    speakingWpm: 140,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    unavailableReason: 'Punjabi prompt profile and local TTS voice are not implemented yet.',
  },
  {
    code: 'or',
    commonName: 'Odia',
    nativeName: 'ଓଡ଼ିଆ',
    region: 'indian',
    script: 'Odia',
    direction: 'ltr',
    speakingWpm: 132,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    unavailableReason: 'Odia prompt profile and local TTS voice are not implemented yet.',
  },
  {
    code: 'as',
    commonName: 'Assamese',
    nativeName: 'অসমীয়া',
    region: 'indian',
    script: 'Bengali-Assamese',
    direction: 'ltr',
    speakingWpm: 128,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    distinctFrom: ['bn'],
    unavailableReason: 'Assamese prompt profile and local TTS voice are not implemented yet.',
  },
  {
    code: 'ta',
    commonName: 'Tamil',
    nativeName: 'தமிழ்',
    region: 'indian',
    script: 'Tamil',
    direction: 'ltr',
    speakingWpm: 130,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    unavailableReason: 'Tamil prompt profile and local TTS voice are not implemented yet.',
  },
  {
    code: 'te',
    commonName: 'Telugu',
    nativeName: 'తెలుగు',
    region: 'indian',
    script: 'Telugu',
    direction: 'ltr',
    speakingWpm: 132,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    unavailableReason: 'Telugu prompt profile and local TTS voice are not implemented yet.',
  },
  {
    code: 'kn',
    commonName: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    region: 'indian',
    script: 'Kannada',
    direction: 'ltr',
    speakingWpm: 132,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    unavailableReason: 'Kannada prompt profile and local TTS voice are not implemented yet.',
  },
  {
    code: 'ml',
    commonName: 'Malayalam',
    nativeName: 'മലയാളം',
    region: 'indian',
    script: 'Malayalam',
    direction: 'ltr',
    speakingWpm: 128,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    unavailableReason: 'Malayalam prompt profile and local TTS voice are not implemented yet.',
  },
  {
    code: 'ur',
    commonName: 'Urdu',
    nativeName: 'اردو',
    region: 'indian',
    script: 'Arabic',
    direction: 'rtl',
    speakingWpm: 138,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    unavailableReason: 'Urdu RTL prompt profile, validator, and local TTS voice are not implemented yet.',
  },
  {
    code: 'raj',
    commonName: 'Rajasthani',
    nativeName: 'राजस्थानी',
    region: 'indian',
    script: 'Devanagari',
    direction: 'ltr',
    speakingWpm: 135,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    distinctFrom: ['hi'],
    unavailableReason: 'Rajasthani prompt profile and local TTS voice are not implemented yet.',
  },
  {
    code: 'bgc',
    commonName: 'Haryanvi',
    nativeName: 'हरियाणवी',
    region: 'indian',
    script: 'Devanagari',
    direction: 'ltr',
    speakingWpm: 138,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    distinctFrom: ['hi'],
    unavailableReason: 'Haryanvi prompt profile and local TTS voice are not implemented yet.',
  },

  // International languages (7)
  {
    code: 'fr',
    commonName: 'French',
    nativeName: 'Français',
    region: 'international',
    script: 'Latin',
    direction: 'ltr',
    speakingWpm: 145,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    unavailableReason: 'French prompt profile and local TTS voice are not implemented yet.',
  },
  {
    code: 'es',
    commonName: 'Spanish',
    nativeName: 'Español',
    region: 'international',
    script: 'Latin',
    direction: 'ltr',
    speakingWpm: 150,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    unavailableReason: 'Spanish prompt profile and local TTS voice are not implemented yet.',
  },
  {
    code: 'pt',
    commonName: 'Portuguese',
    nativeName: 'Português',
    region: 'international',
    script: 'Latin',
    direction: 'ltr',
    speakingWpm: 145,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    unavailableReason: 'Portuguese prompt profile and local TTS voice are not implemented yet.',
  },
  {
    code: 'ar',
    commonName: 'Arabic',
    nativeName: 'العربية',
    region: 'international',
    script: 'Arabic',
    direction: 'rtl',
    speakingWpm: 132,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    unavailableReason: 'Arabic RTL prompt profile, validator, and local TTS voice are not implemented yet.',
  },
  {
    code: 'zh-Hans',
    commonName: 'Chinese Simplified',
    nativeName: '简体中文',
    region: 'international',
    script: 'HanSimplified',
    direction: 'ltr',
    speakingWpm: 150,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    unavailableReason: 'Chinese Simplified prompt profile and local TTS voice are not implemented yet.',
  },
  {
    code: 'zh-Hant',
    commonName: 'Chinese Traditional',
    nativeName: '繁體中文',
    region: 'international',
    script: 'HanTraditional',
    direction: 'ltr',
    speakingWpm: 150,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    unavailableReason: 'Chinese Traditional prompt profile and local TTS voice are not implemented yet.',
  },
  {
    code: 'ja',
    commonName: 'Japanese',
    nativeName: '日本語',
    region: 'international',
    script: 'Japanese',
    direction: 'ltr',
    speakingWpm: 140,
    scriptStatus: 'NOT_IMPLEMENTED',
    subtitleStatus: 'NOT_IMPLEMENTED',
    unavailableReason: 'Japanese prompt profile and local TTS voice are not implemented yet.',
  },

  // Legacy mixed compatibility
  {
    code: 'en-bn',
    commonName: 'Mixed (English + Bengali)',
    nativeName: 'English + বাংলা',
    region: 'mixed',
    script: 'Mixed',
    direction: 'ltr',
    speakingWpm: 135,
    scriptStatus: 'SCRIPT_GENERATION_AVAILABLE',
    subtitleStatus: 'SUBTITLE_RENDERING_VERIFIED',
  },
] as const;

export const ALL_LANGUAGE_CODES: [string, ...string[]] = [
  LANGUAGE_REGISTRY[0].code,
  ...LANGUAGE_REGISTRY.slice(1).map((l) => l.code),
];

export function getLanguageEntry(code: string): LanguageRegistryEntry | undefined {
  return LANGUAGE_REGISTRY.find((l) => l.code === code);
}

export function isSupportedLanguageCode(code: string): boolean {
  return Boolean(getLanguageEntry(code));
}

export function buildLanguageRegistryCapabilities(installedVoiceIds: string[]): HydratedLanguageCapability[] {
  return LANGUAGE_REGISTRY.map((entry) => {
    const voiceInfo = getAvailableVoicesForLanguage(entry.code, installedVoiceIds);
    const ttsStatus: LanguageTtsStatus =
      voiceInfo.voices.length > 0
        ? entry.code === 'en' || entry.code === 'bn'
          ? 'TTS_VERIFIED'
          : 'TTS_AVAILABLE_UNVERIFIED'
        : 'TTS_UNAVAILABLE';
    const scriptGenerationReady = entry.scriptStatus !== 'NOT_IMPLEMENTED';
    const nativeQualityVerification =
      entry.scriptStatus === 'NOT_IMPLEMENTED'
        ? 'NOT_IMPLEMENTED'
        : entry.code === 'en'
        ? 'NATIVE_QUALITY_VERIFIED'
        : 'NATIVE_REVIEW_REQUIRED';
    const ttsAvailability = voiceInfo.voices.length > 0 ? 'TTS_AVAILABLE' : 'TTS_UNAVAILABLE';
    const fullNarrationWorkflow =
      entry.code === 'en' && voiceInfo.voices.length > 0
        ? 'FULL_WORKFLOW_VERIFIED'
        : scriptGenerationReady || voiceInfo.voices.length > 0
        ? 'PARTIAL_MANUAL_OR_EXPERIMENTAL'
        : 'NOT_IMPLEMENTED';

    return {
      ...entry,
      ttsStatus,
      installedVoices: voiceInfo.voices,
      scriptGenerationReady,
      overallStatus: scriptGenerationReady ? entry.scriptStatus : 'NOT_IMPLEMENTED',
      capabilityStates: {
        scriptGeneration: entry.scriptStatus,
        nativeQualityVerification,
        ttsAvailability,
        ttsQualityVerification: ttsStatus,
        subtitleRendering: entry.subtitleStatus,
        fullNarrationWorkflow,
      },
    };
  });
}

/**
 * Format subtitle text preserving native script and applying Unicode RTL embedding for Urdu/Arabic.
 */
export function formatSubtitleTextForDirection(text: string, languageCode: string): string {
  const entry = getLanguageEntry(languageCode);
  if (entry?.direction === 'rtl') {
    const clean = text.replace(/[\u202A-\u202E]/g, '').trim();
    return `\u202B${clean}\u202C`;
  }
  return text;
}

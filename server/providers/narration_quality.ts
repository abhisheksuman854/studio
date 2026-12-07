/**
 * Language-Specific Quality Evaluation Interface
 *
 * Separates mechanical/rule-based checks from native fluency certification.
 * Rule-based validators can flag suspicious output, but never certify native fluency.
 */

export type NativeReviewStatus =
  | 'RULE_CHECKED_ONLY'
  | 'NATIVE_REVIEW_REQUIRED'
  | 'NATIVE_REVIEW_VERIFIED';

export interface LanguageQualityEvaluation {
  languageCode: string;
  languageIdentification: {
    passed: boolean;
    detectedScript: 'Latin' | 'Bengali' | 'Devanagari' | 'Mixed' | 'Unknown';
    notes: string[];
  };
  scriptCorrectness: {
    passed: boolean;
    warnings: string[];
  };
  grammar: {
    passed: boolean;
    warnings: string[];
  };
  nativeNaturalness: {
    status: NativeReviewStatus;
    canCertifyFluency: false;
    warnings: string[];
  };
  dialectConsistency: {
    passed: boolean;
    dialect: string;
    warnings: string[];
  };
  storyCoherence: {
    passed: boolean;
    warnings: string[];
  };
  repetition: {
    passed: boolean;
    warnings: string[];
  };
  instructionAdherence: {
    passed: boolean;
    hasUnrelatedTimestampsOrChapters: boolean;
    warnings: string[];
  };
  completeness: {
    passed: boolean;
    truncated: boolean;
    warnings: string[];
  };
  nativeReviewRequired: boolean;
  overallAcceptableForDraft: boolean;
}

export function detectDominantScript(text: string): 'Latin' | 'Bengali' | 'Devanagari' | 'Mixed' | 'Unknown' {
  const bnCount = (text.match(/[\u0980-\u09FF]/g) || []).length;
  const devCount = (text.match(/[\u0900-\u097F]/g) || []).length;
  const latCount = (text.match(/[a-zA-Z]/g) || []).length;
  const total = bnCount + devCount + latCount;
  if (total === 0) return 'Unknown';
  if (bnCount / total > 0.7) return 'Bengali';
  if (devCount / total > 0.7) return 'Devanagari';
  if (latCount / total > 0.7) return 'Latin';
  return 'Mixed';
}

export function evaluateLanguageQuality(params: {
  script: string;
  language: string;
  dialect?: string;
  doneReason?: string;
  contentWarnings: string[];
  languageWarnings: string[];
  severeLanguageFailure: boolean;
  truncated: boolean;
  durationTooShort?: boolean;
}): LanguageQualityEvaluation {
  const trimmed = (params.script || '').trim();
  const detectedScript = detectDominantScript(trimmed);
  const dialect = params.dialect || 'standard';

  const hasTimestampsOrChapters =
    /(?:\[\s*\d{1,2}:\d{2}\s*\]|\b(?:Chapter|Scene)\s+\d+\s*:)/i.test(trimmed) ||
    /^#{1,3}\s+/m.test(trimmed) ||
    /^\[(?:Introduction|Conclusion|Hook|Outro)\]/im.test(trimmed);

  const instructionWarnings: string[] = [];
  if (hasTimestampsOrChapters) {
    instructionWarnings.push('Output introduced unrequested timestamp or chapter/scene markers.');
  }

  const repetitionWarnings = params.contentWarnings.filter((w) => /repeat/i.test(w));
  const completenessWarnings = params.truncated
    ? ['Script is truncated or ends with an incomplete sentence.']
    : [];

  const grammarWarnings = [...params.languageWarnings];
  const nativeReviewRequired = params.language === 'bho' || params.language === 'hi' || params.language === 'bn';

  return {
    languageCode: params.language,
    languageIdentification: {
      passed: !params.severeLanguageFailure,
      detectedScript,
      notes: params.languageWarnings.length > 0 ? params.languageWarnings : [`Detected ${detectedScript} script.`],
    },
    scriptCorrectness: {
      passed: !params.severeLanguageFailure,
      warnings: params.languageWarnings,
    },
    grammar: {
      passed: !params.severeLanguageFailure,
      warnings: grammarWarnings,
    },
    nativeNaturalness: {
      status: nativeReviewRequired ? 'NATIVE_REVIEW_REQUIRED' : 'RULE_CHECKED_ONLY',
      canCertifyFluency: false,
      warnings: nativeReviewRequired
        ? ['Rule-based checks passed/flagged only; independent native-language review is required to certify fluency.']
        : [],
    },
    dialectConsistency: {
      passed: !params.severeLanguageFailure,
      dialect,
      warnings: [],
    },
    storyCoherence: {
      passed: params.contentWarnings.length === 0 && !params.truncated,
      warnings: params.contentWarnings,
    },
    repetition: {
      passed: repetitionWarnings.length === 0,
      warnings: repetitionWarnings,
    },
    instructionAdherence: {
      passed: !hasTimestampsOrChapters,
      hasUnrelatedTimestampsOrChapters: hasTimestampsOrChapters,
      warnings: instructionWarnings,
    },
    completeness: {
      passed: !params.truncated,
      truncated: params.truncated,
      warnings: completenessWarnings,
    },
    nativeReviewRequired,
    overallAcceptableForDraft:
      !params.severeLanguageFailure &&
      !params.truncated &&
      !params.durationTooShort &&
      !hasTimestampsOrChapters &&
      params.contentWarnings.length === 0,
  };
}

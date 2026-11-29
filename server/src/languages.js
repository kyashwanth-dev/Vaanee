export const SUPPORTED_LANGUAGES = Object.freeze({
  "ar-SA": { name: "Arabic", translateCode: "ar" },
  "de-DE": { name: "German", translateCode: "de" },
  "en-US": { name: "English", translateCode: "en" },
  "es-US": { name: "Spanish", translateCode: "es" },
  "fr-FR": { name: "French", translateCode: "fr" },
  "hi-IN": { name: "Hindi", translateCode: "hi" },
  "it-IT": { name: "Italian", translateCode: "it" },
  "ja-JP": { name: "Japanese", translateCode: "ja" },
  "ko-KR": { name: "Korean", translateCode: "ko" },
  "pt-BR": { name: "Portuguese", translateCode: "pt" },
  "zh-CN": { name: "Chinese (Simplified)", translateCode: "zh" },
});

export function isSupportedLanguage(language) {
  return typeof language === "string" && Object.hasOwn(SUPPORTED_LANGUAGES, language);
}

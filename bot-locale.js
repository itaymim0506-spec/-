function botText(guildId, english) {
  return english;
}

function localizedDefault(guildId, value, englishDefault, hebrewDefault) {
  const text = String(value || "");
  if (!text || text === englishDefault || text === hebrewDefault) return englishDefault;
  return englishOnlyText(text, englishDefault);
}

function englishOnlyText(value, fallback = "") {
  const text = String(value ?? "");
  return !text.trim() || /[\u0590-\u05FF]/u.test(text) ? fallback : text;
}

module.exports = {
  botText,
  englishOnlyText,
  localizedDefault,
};

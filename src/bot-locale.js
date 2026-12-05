const { getGuildConfig } = require("./config-store");

function getBotLanguage(guildId) {
  return getGuildConfig(guildId).botLanguage === "he" ? "he" : "en";
}

function botText(guildId, english, hebrew) {
  return getBotLanguage(guildId) === "he" ? hebrew : english;
}

function localizedDefault(guildId, value, englishDefault, hebrewDefault) {
  if (!value || value === englishDefault || value === hebrewDefault) {
    return botText(guildId, englishDefault, hebrewDefault);
  }
  return value;
}

module.exports = {
  botText,
  getBotLanguage,
  localizedDefault,
};

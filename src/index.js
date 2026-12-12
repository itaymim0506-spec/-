require("dotenv").config();

const fs = require("fs");
const path = require("path");

const {
  AudioPlayerStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  getVoiceConnection,
  joinVoiceChannel,
  VoiceConnectionStatus,
} = require("@discordjs/voice");
const play = require("play-dl");

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  PermissionFlagsBits,
  REST,
  Routes,
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
} = require("discord.js");

const DISCORD_TOKEN = String(process.env.DISCORD_TOKEN || "")
  .trim()
  .replace(/^Bot\s+/i, "");
const { CLIENT_ID } = process.env;

const { getGuildConfig, setGuildConfig } = require("./config-store");
const { botText, englishOnlyText, localizedDefault } = require("./bot-locale");
const { getActiveGiveaways, getGiveaway, setGiveaway, updateGiveaway } = require("./giveaway-store");
const { isPremiumGuild, readPremiumGuildIds } = require("./premium-store");
const { buildSlashCommands } = require("./slash-commands");
const APP_VERSION = "private-chat-premium-v2";

if (!DISCORD_TOKEN) {
  console.error("Missing DISCORD_TOKEN in .env");
}

process.on("unhandledRejection", (error) => {
  console.error("Unhandled rejection:", error);
});

process.on("uncaughtException", (error) => {
  console.error("Uncaught exception:", error);
});

const VERIFY_BUTTON_ID = "verify_member";
const HELP_CLAIM_BUTTON_ID = "claim_help";
const TICKET_SELECT_MENU_ID = "select_ticket_type";
const TICKET_CLAIM_BUTTON_ID = "claim_ticket";
const TICKET_CLOSE_BUTTON_ID = "close_ticket";
const TICKET_PANEL_IMAGE_PATH = path.join(
  process.env.USERPROFILE || "C:\\Users\\איתי",
  "Downloads",
  "ChatGPT Image May 13, 2026, 08_57_08 PM.png",
);
const TICKET_PANEL_IMAGE_NAME = "tickets-banner.png";
const EDIT_BATTLE_PANEL_CHANNEL_ID = "1504184944283488328";
const EDIT_BATTLE_JOIN_BUTTON_ID = "join_edit_battle";
const RANDOM_PRIVATE_CHAT_BUTTON_ID = "random_private_chat";
const PRIVATE_CHAT_INVITATIONS_BUTTON_ID = "private_chat_invitations";
const PRIVATE_CHAT_ACCEPT_PREFIX = "private_chat_accept:";
const PRIVATE_CHAT_DECLINE_PREFIX = "private_chat_decline:";
const PRIVATE_CHAT_USER_SELECT_ID = "private_chat_user_select";
const PRIVATE_CHAT_CHOOSE_VIDEO_PREFIX = "private_chat_choose_video:";
const PRIVATE_CHAT_VIDEO_SELECT_PREFIX = "private_chat_video_select:";
const PRIVATE_CHAT_VIDEO_PAGE_PREFIX = "private_chat_video_page:";
const GIVEAWAY_JOIN_PREFIX = "giveaway_join_";
const EDIT_BATTLE_IMAGE_PATH = path.join(
  process.env.USERPROFILE || "C:\\Users\\איתי",
  "Downloads",
  "ChatGPT Image May 13, 2026, 09_18_40 PM.png",
);
const EDIT_BATTLE_IMAGE_NAME = "edit-battle.png";
const VERIFY_IMAGE_URL = "https://cdn.discordapp.com/attachments/1484641087355359344/1501598281829060689/2f1a380c-89e9-46a0-9bd8-2657e4e631a3.png?ex=69fca7e0&is=69fb5660&hm=35ebdc5326ea02c23655ea26ae2819dc5c20aaea1dda0cdf704b96e140bc3e7e&";

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
  ],
});

client.on(Events.Error, (error) => {
  console.error("Discord client error:", error);
});

const privateChatInvites = new Map();
const randomPrivateChatQueues = new Map();
const finishVotesByChannel = new Map();
const privateChatBattleSessions = new Map();
const privateChatBattleStarting = new Set();
const closingChannels = new Set();
const spamBuckets = new Map();
const musicQueues = new Map();
const FREE_TICKET_TYPE_LIMIT = 3;
const FREE_BLOCKED_WORD_LIMIT = 15;

function isStaff(member) {
  const { staffRoleIds } = getGuildConfig(member.guild.id);
  return member.permissions?.has(PermissionFlagsBits.ManageGuild)
    || staffRoleIds.some((roleId) => member.roles.cache.has(roleId));
}

function canOpenTicket(member) {
  const { ticketOpenRoleId } = getGuildConfig(member.guild.id);
  if (!ticketOpenRoleId) return true;
  return member.roles.cache.has(ticketOpenRoleId);
}

function isFeatureEnabled(guildId, featureName) {
  if (!isPremiumGuild(guildId) && ["editBattles", "giveaways"].includes(featureName)) return false;
  const { features } = getGuildConfig(guildId);
  return features?.[featureName] !== false;
}

function bt(guildId, english, hebrew) {
  return botText(guildId, english, hebrew);
}

function normalizeModerationText(value) {
  return String(value || "").toLowerCase();
}

function getBlockedWord(content, blockedWords) {
  const normalizedContent = normalizeModerationText(content);
  return (blockedWords || []).slice(0, 15).find((word) => word && normalizedContent.includes(normalizeModerationText(word)));
}

async function sendModerationLog(guild, config, text) {
  if (!config.moderationLogChannelId) return;
  const channel = await guild.channels.fetch(config.moderationLogChannelId).catch(() => null);
  if (!channel?.isTextBased()) return;
  await channel.send(text).catch(console.error);
}

async function handleModeration(message) {
  if (!message.guild || message.author.bot || !message.member) return false;
  const config = getGuildConfig(message.guild.id);
  if (!config.features?.moderation) return false;
  if (isStaff(message.member)) return false;

  const blockedWords = isPremiumGuild(message.guild.id)
    ? config.blockedWords
    : (config.blockedWords || []).slice(0, FREE_BLOCKED_WORD_LIMIT);
  const blockedWord = getBlockedWord(message.content, blockedWords);
  if (blockedWord) {
    await message.delete().catch(console.error);
    const warning = localizedDefault(message.guild.id, config.blockedWordsMessage,
      "The message was deleted because it contains a blocked word.", "ההודעה נמחקה כי היא כוללת מילה אסורה.");
    await message.channel.send(`${message.author}, ${warning}`)
      .then((warning) => setTimeout(() => warning.delete().catch(() => {}), 5000))
      .catch(console.error);
    await sendModerationLog(message.guild, config, bt(message.guild.id,
      `A message containing a blocked word from ${message.author} was deleted in ${message.channel}. Word: \`${blockedWord}\``,
      `נמחקה הודעה עם מילה אסורה מאת ${message.author} בחדר ${message.channel}. מילה: \`${blockedWord}\``));
    return true;
  }

  const now = Date.now();
  const windowMs = Math.max(2, Number(config.antiSpamWindowSeconds || 6)) * 1000;
  const maxMessages = Math.max(2, Number(config.antiSpamMaxMessages || 5));
  const bucketKey = `${message.guild.id}:${message.channel.id}:${message.author.id}`;
  const recentMessages = (spamBuckets.get(bucketKey) || []).filter((timestamp) => now - timestamp <= windowMs);
  recentMessages.push(now);
  spamBuckets.set(bucketKey, recentMessages);

  if (recentMessages.length > maxMessages) {
    await message.delete().catch(console.error);
    const warning = localizedDefault(message.guild.id, config.antiSpamMessage,
      "Please do not spam.", "נא לא להספים.");
    await message.channel.send(`${message.author}, ${warning}`)
      .then((warning) => setTimeout(() => warning.delete().catch(() => {}), 5000))
      .catch(console.error);
    await sendModerationLog(message.guild, config, bt(message.guild.id,
      `A spam message from ${message.author} was deleted in ${message.channel}. ${recentMessages.length} messages in ${Math.round(windowMs / 1000)} seconds.`,
      `נמחקה הודעת ספאם מאת ${message.author} בחדר ${message.channel}. ${recentMessages.length} הודעות בתוך ${Math.round(windowMs / 1000)} שניות.`));
    return true;
  }

  return false;
}

function getValidCategoryId(guild, categoryId) {
  const category = categoryId ? guild.channels.cache.get(categoryId) : null;
  return category?.type === ChannelType.GuildCategory ? category.id : null;
}

function getValidRoleIds(guild, roleIds) {
  return roleIds.filter((roleId) => guild.roles.cache.has(roleId));
}

async function botCanManageChannels(guild) {
  const botMember = guild.members.me ?? await guild.members.fetchMe().catch(() => null);
  return botMember?.permissions.has(PermissionFlagsBits.ManageChannels) ?? false;
}

async function getOrCreateTicketCategory(guild, configuredCategoryId) {
  const validCategoryId = getValidCategoryId(guild, configuredCategoryId);
  if (validCategoryId) return validCategoryId;

  const existingCategory = guild.channels.cache.find((channel) => (
    channel.type === ChannelType.GuildCategory && ["tickets", "טיקטים"].includes(channel.name.toLowerCase())
  ));
  if (existingCategory) {
    setGuildConfig(guild.id, { ticketCategoryId: existingCategory.id });
    return existingCategory.id;
  }

  const category = await guild.channels.create({
    name: botText(guild.id, "Tickets", "טיקטים"),
    type: ChannelType.GuildCategory,
  });

  setGuildConfig(guild.id, { ticketCategoryId: category.id });
  return category.id;
}

async function createTicketChannel(guild, options) {
  try {
    return await guild.channels.create(options);
  } catch (error) {
    console.error("Ticket channel create with category failed:", error);

    if (!options.parent) throw error;

    return guild.channels.create({
      ...options,
      parent: null,
    });
  }
}

function getTicketOwnerId(channel) {
  return channel.topic?.match(/^ticket:[a-z0-9-]+:(\d+)/)?.[1]
    ?? channel.topic?.match(/^player-report-ticket:(\d+)/)?.[1]
    ?? null;
}

function getTicketClaimedUserId(channel) {
  return channel.topic?.match(/^ticket:[a-z0-9-]+:\d+(?::number:\d+)?:claimed:(\d+)/)?.[1] ?? null;
}

function getEditBattleUserIds(channel) {
  const match = channel.topic?.match(/^(?:edit-battle|private-chat):(\d+):(\d+)/);
  return match ? [match[1], match[2]] : [];
}

function getFinishRequiredUserIds(channel) {
  const editBattleUserIds = getEditBattleUserIds(channel);
  if (editBattleUserIds.length === 2) return editBattleUserIds;

  const ticketOwnerId = getTicketOwnerId(channel);
  const ticketClaimedUserId = getTicketClaimedUserId(channel);
  if (ticketOwnerId && ticketClaimedUserId) return [ticketOwnerId, ticketClaimedUserId];

  return [];
}

function getPrivateChatCloseCommand(guildId) {
  const configuredCommand = String(getGuildConfig(guildId).privateChatCloseCommand || "done")
    .trim()
    .replace(/^!+/, "")
    .toLowerCase();
  return /^[a-z0-9_-]{1,32}$/i.test(configuredCommand) ? configuredCommand : "done";
}

function hasEveryoneFinished(channel) {
  const requiredUserIds = getFinishRequiredUserIds(channel);
  const finishVotes = finishVotesByChannel.get(channel.id);
  return requiredUserIds.length === 2 && requiredUserIds.every((userId) => finishVotes?.has(userId));
}

async function fetchAllMessages(channel) {
  const messages = [];
  let before;

  while (true) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch?.size) break;
    messages.push(...batch.values());
    before = batch.last().id;
    if (batch.size < 100) break;
  }

  return messages.sort((a, b) => a.createdTimestamp - b.createdTimestamp);
}

function isPrivateChatVideoUrl(rawUrl) {
  try {
    if (/\.(?:mp4|mov|webm|mkv|avi|m4v|mpeg|mpg)$/i.test(String(rawUrl))) return true;
    const url = new URL(rawUrl);
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    if (/\.(?:mp4|mov|webm|mkv|avi|m4v|mpeg|mpg)(?:$|[?#])/i.test(url.pathname + url.search)) return true;
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    return ['youtube.com', 'youtu.be', 'tiktok.com', 'instagram.com', 'twitch.tv', 'vimeo.com', 'streamable.com', 'medal.tv', 'reddit.com', 'x.com', 'twitter.com']
      .some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

function collectPrivateChatVideos(messages) {
  const videos = [];
  const seenUrls = new Set();
  const addVideo = (url, label, authorId) => {
    if (!url || seenUrls.has(url)) return;
    seenUrls.add(url);
    videos.push({ id: String(videos.length), url, label: label.slice(0, 100), authorId });
  };

  for (const message of messages) {
    if (message.author?.bot) continue;
    const authorLabel = message.member?.displayName || message.author?.globalName || message.author?.username || 'User';
    for (const attachment of message.attachments?.values?.() || []) {
      const isVideo = String(attachment.contentType || '').toLowerCase().startsWith('video/')
        || isPrivateChatVideoUrl(attachment.url || '')
        || isPrivateChatVideoUrl(attachment.name || '');
      if (isVideo && attachment.url) {
        addVideo(attachment.url, `${authorLabel} — ${attachment.name || 'video'}`, message.author.id);
      }
    }

    const messageUrls = [
      ...(message.content?.match(/https?:\/\/[^\s<>]+/gi) || []).map((url) => url.replace(/[),.!?]+$/g, '')),
      ...(message.embeds || []).flatMap((embed) => [embed.url, embed.video?.url].filter(Boolean)),
    ];
    for (const url of messageUrls) {
      if (!isPrivateChatVideoUrl(url)) continue;
      let hostLabel = url;
      try { hostLabel = new URL(url).hostname.replace(/^www\./, ''); } catch {}
      addVideo(url, `${authorLabel} — ${hostLabel}`, message.author.id);
    }
  }

  return videos;
}

function buildPrivateChatVideoSelectionComponents(session, userId, requestedPage = 0) {
  const otherUserId = session.participants.find((participantId) => participantId !== userId);
  const alreadyChosenVideoId = session.selections[otherUserId];
  const availableVideos = session.videos.filter((video) => video.id !== alreadyChosenVideoId);
  const pageSize = 25;
  const pageCount = Math.max(1, Math.ceil(availableVideos.length / pageSize));
  const page = Math.max(0, Math.min(requestedPage, pageCount - 1));
  const options = availableVideos.slice(page * pageSize, (page + 1) * pageSize).map((video) => ({
    label: video.label,
    description: video.url.slice(0, 100),
    value: video.id,
  }));
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`${PRIVATE_CHAT_VIDEO_SELECT_PREFIX}${session.channelId}:${userId}:${page}`)
    .setPlaceholder(botText(session.guildId, 'Choose your edit', 'בחרו את האדיט שלכם'))
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(options);
  const rows = [new ActionRowBuilder().addComponents(menu)];

  if (pageCount > 1) {
    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${PRIVATE_CHAT_VIDEO_PAGE_PREFIX}${session.channelId}:${userId}:${page - 1}`)
        .setLabel(botText(session.guildId, 'Previous', 'הקודם'))
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === 0),
      new ButtonBuilder()
        .setCustomId(`${PRIVATE_CHAT_VIDEO_PAGE_PREFIX}${session.channelId}:${userId}:${page + 1}`)
        .setLabel(botText(session.guildId, 'Next', 'הבא'))
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page >= pageCount - 1),
    ));
  }

  return rows;
}

function messageToTranscriptLine(message) {
  const time = new Date(message.createdTimestamp).toISOString();
  const author = `${message.author?.tag || message.author?.username || "Unknown"} (${message.author?.id || "unknown"})`;
  const content = message.content || "";
  const attachments = [...message.attachments.values()].map((attachment) => attachment.url);
  const embeds = message.embeds?.length ? [`[${message.embeds.length} embed(s)]`] : [];
  const extras = [...attachments, ...embeds].join(" ");
  return `[${time}] ${author}: ${content}${extras ? ` ${extras}` : ""}`;
}

async function sendTicketTranscript(channel, closedByLabel = "Unknown") {
  if (!isPremiumGuild(channel.guild.id)) return;
  const ticketOwnerId = getTicketOwnerId(channel);
  if (!ticketOwnerId) return;

  const { ticketTranscriptChannelId } = getGuildConfig(channel.guild.id);
  if (!ticketTranscriptChannelId) return;

  const transcriptChannel = await channel.guild.channels.fetch(ticketTranscriptChannelId).catch(() => null);
  if (!transcriptChannel?.isTextBased()) return;

  const messages = await fetchAllMessages(channel);
  const transcript = [
    `${bt(channel.guild.id, "Transcript", "תמליל")} #${channel.name}`,
    `${bt(channel.guild.id, "Guild", "שרת")}: ${channel.guild.name} (${channel.guild.id})`,
    `${bt(channel.guild.id, "Channel", "חדר")}: ${channel.name} (${channel.id})`,
    `${bt(channel.guild.id, "Ticket owner", "פותח הטיקט")}: ${ticketOwnerId}`,
    `${bt(channel.guild.id, "Closed by", "נסגר על ידי")}: ${closedByLabel}`,
    `${bt(channel.guild.id, "Created at", "נוצר בתאריך")}: ${channel.createdAt?.toISOString() || "unknown"}`,
    `${bt(channel.guild.id, "Closed at", "נסגר בתאריך")}: ${new Date().toISOString()}`,
    "",
    ...messages.map(messageToTranscriptLine),
    "",
  ].join("\n");

  const buffer = Buffer.from(transcript, "utf8");
  const safeName = channel.name.replace(/[^a-z0-9-]/gi, "-").slice(0, 60) || "ticket";

  await transcriptChannel.send({
    content: bt(channel.guild.id,
      `Ticket transcript for ${channel.name} | Opened by <@${ticketOwnerId}> | Closed by ${closedByLabel}`,
      `תמליל הטיקט ${channel.name} | נפתח על ידי <@${ticketOwnerId}> | נסגר על ידי ${closedByLabel}`),
    files: [{ attachment: buffer, name: `${safeName}-transcript.txt` }],
  }).catch(console.error);
}

async function scheduleChannelClose(channel, reason) {
  if (closingChannels.has(channel.id)) return;
  closingChannels.add(channel.id);

  const isTicketChannel = Boolean(getTicketOwnerId(channel));
  if (isTicketChannel) {
    await sendTicketTranscript(channel, bt(channel.guild.id, "automatic closure", "סגירה אוטומטית")).catch(console.error);
  }
  await channel.send(reason).catch(console.error);
  setTimeout(() => {
    finishVotesByChannel.delete(channel.id);
    privateChatBattleSessions.delete(channel.id);
    privateChatBattleStarting.delete(channel.id);
    closingChannels.delete(channel.id);
    channel.delete("Both users finished").catch(console.error);
  }, 5000);
}

function slug(value, fallback = "ticket") {
  const cleaned = String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return cleaned || fallback;
}

function getTicketTypes(guildId) {
  const config = getGuildConfig(guildId);
  const ticketTypes = Array.isArray(config.ticketTypes) && config.ticketTypes.length
    ? config.ticketTypes
    : [{
      id: "general",
      buttonLabel: config.ticketButtonLabel || bt(guildId, "Open ticket", "פתח טיקט"),
      channelPrefix: config.ticketChannelPrefix || "ticket",
      embedTitle: config.ticketEmbedTitle || bt(guildId, "New ticket", "טיקט חדש"),
      intro: config.ticketIntro || bt(guildId, "Write what you need help with. Staff will respond as soon as possible.", "כתוב כאן במה אתה צריך עזרה. הצוות יענה לך בהקדם."),
    }];

  const visibleTicketTypes = isPremiumGuild(guildId)
    ? ticketTypes
    : ticketTypes.slice(0, FREE_TICKET_TYPE_LIMIT);

  return visibleTicketTypes
    .map((ticketType, index) => {
      const id = slug(ticketType.id || ticketType.buttonLabel || `ticket-${index + 1}`, `ticket-${index + 1}`);
      return {
        id,
        buttonId: `open_ticket_${id}`,
        buttonLabel: localizedDefault(guildId, ticketType.buttonLabel, "Open ticket", `טיקט ${index + 1}`),
        channelPrefix: slug(ticketType.channelPrefix || ticketType.buttonLabel || id, "ticket"),
        embedTitle: localizedDefault(guildId, ticketType.embedTitle || ticketType.buttonLabel, "New ticket", "טיקט חדש"),
        intro: localizedDefault(guildId, ticketType.intro, "Write what you need help with. Staff will respond as soon as possible.", "כתוב כאן במה אתה צריך עזרה. הצוות יענה לך בהקדם."),
        buttonStyle: ticketType.buttonStyle || "primary",
      };
    });
}

function getTicketTypeByButton(buttonId, guildId) {
  return getTicketTypes(guildId).find((ticketType) => ticketType.buttonId === buttonId);
}

function getTicketTypeById(ticketId, guildId) {
  return getTicketTypes(guildId).find((ticketType) => ticketType.id === ticketId);
}

function getTicketButtonStyle(styleName) {
  const styles = {
    primary: ButtonStyle.Primary,
    secondary: ButtonStyle.Secondary,
    success: ButtonStyle.Success,
    danger: ButtonStyle.Danger,
  };
  return styles[styleName] || ButtonStyle.Primary;
}

function buildTicketChannelName(config, ticketType, user, ticketNumber) {
  if (config.ticketNameMode === "user") return `ticket-${slug(user.username || user.id, user.id)}`;
  if (config.ticketNameMode === "reason") return `ticket-${slug(ticketType.buttonLabel || ticketType.channelPrefix, ticketType.channelPrefix)}`;
  return `ticket-${String(ticketNumber).padStart(4, "0")}`;
}

function parseColor(value, fallback = 0x2ecc71) {
  const hex = String(value || "").trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(hex)) return Number.parseInt(hex, 16);
  return fallback;
}

function formatTemplate(template, member) {
  return String(template || "")
    .replaceAll("{user}", `${member}`)
    .replaceAll("{username}", member.user.username)
    .replaceAll("{server}", member.guild.name);
}

function formatTimestamp(ms) {
  return `<t:${Math.floor(ms / 1000)}:R>`;
}

function pickWinners(participants, winnerCount) {
  const pool = [...new Set(participants)];
  const winners = [];
  while (pool.length && winners.length < winnerCount) {
    const index = Math.floor(Math.random() * pool.length);
    winners.push(pool.splice(index, 1)[0]);
  }
  return winners;
}

function buildGiveawayMessage(giveaway) {
  const guildId = giveaway.guildId;
  const ended = Boolean(giveaway.ended);
  const winnersText = giveaway.winnerIds?.length
    ? giveaway.winnerIds.map((userId) => `<@${userId}>`).join(", ")
    : bt(guildId, "None yet", "עדיין אין");

  const embed = new EmbedBuilder()
    .setColor(ended ? 0x2ecc71 : 0xf1c40f)
    .setTitle(`🎉 ${englishOnlyText(giveaway.prize, "New prize")}`)
    .setDescription(localizedDefault(guildId, giveaway.description, "Click the button to join the giveaway.", "לחצו על הכפתור כדי להשתתף בהגרלה."))
    .addFields(
      { name: bt(guildId, "Winners", "זוכים"), value: String(giveaway.winnerCount || 1), inline: true },
      { name: bt(guildId, "Participants", "משתתפים"), value: String(giveaway.participants?.length || 0), inline: true },
      { name: ended ? bt(guildId, "Selected winners", "זוכים שנבחרו") : bt(guildId, "Ends", "מסתיימת"), value: ended ? winnersText : formatTimestamp(giveaway.endAt), inline: false },
    )
    .setTimestamp();

  if (giveaway.imageUrl) embed.setImage(giveaway.imageUrl);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${GIVEAWAY_JOIN_PREFIX}${giveaway.id}`)
      .setLabel(ended ? bt(guildId, "Giveaway ended", "ההגרלה הסתיימה") : bt(guildId, "Join giveaway", "השתתף בהגרלה"))
      .setStyle(ended ? ButtonStyle.Secondary : ButtonStyle.Success)
      .setDisabled(ended),
  );

  return { embeds: [embed], components: [row] };
}

async function finishGiveaway(giveaway) {
  if (!giveaway || giveaway.ended) return;

  const guild = client.guilds.cache.get(giveaway.guildId);
  const channel = guild ? await guild.channels.fetch(giveaway.channelId).catch(() => null) : null;
  if (!channel?.isTextBased()) return;

  const prize = englishOnlyText(giveaway.prize, "New prize");
  const winners = pickWinners(giveaway.participants || [], Number(giveaway.winnerCount || 1));
  const endedGiveaway = {
    ...giveaway,
    ended: true,
    winnerIds: winners,
    endedAt: Date.now(),
  };
  setGiveaway(giveaway.id, endedGiveaway);

  const message = await channel.messages.fetch(giveaway.messageId).catch(() => null);
  if (message) {
    await message.edit(buildGiveawayMessage(endedGiveaway)).catch(console.error);
  }

  if (winners.length) {
    await channel.send(bt(giveaway.guildId,
      `🎉 The **${prize}** giveaway has ended! Winners: ${winners.map((userId) => `<@${userId}>`).join(", ")}`,
      `🎉 The **${prize}** giveaway has ended! Winners: ${winners.map((userId) => `<@${userId}>`).join(", ")}`)).catch(console.error);
  } else {
    await channel.send(bt(giveaway.guildId,
      `The **${prize}** giveaway ended with no participants.`,
      `The **${prize}** giveaway ended with no participants.`)).catch(console.error);
  }
}

async function checkGiveaways() {
  const now = Date.now();
  const dueGiveaways = getActiveGiveaways().filter((giveaway) => Number(giveaway.endAt) <= now);
  for (const giveaway of dueGiveaways) {
    await finishGiveaway(giveaway).catch(console.error);
  }
}

function getMusicQueue(guildId) {
  let queue = musicQueues.get(guildId);
  if (!queue) {
    const player = createAudioPlayer();
    queue = {
      connection: null,
      current: null,
      player,
      songs: [],
      textChannel: null,
    };
    musicQueues.set(guildId, queue);

    player.on(AudioPlayerStatus.Idle, () => {
      queue.current = null;
      playNextSong(guildId).catch(console.error);
    });

    player.on("error", (error) => {
      console.error("Music player error:", error);
      queue.textChannel?.send(bt(guildId, "There was an error playing this song. Skipping to the next one.", "הייתה שגיאה בניגון השיר, מדלג לשיר הבא.")).catch(console.error);
      queue.current = null;
      playNextSong(guildId).catch(console.error);
    });
  }
  return queue;
}

async function resolveSong(url, requestedBy) {
  const validation = await play.validate(url).catch(() => false);
  if (!validation) {
    return null;
  }

  if (validation === "yt_video") {
    const info = await play.video_info(url);
    return {
      requestedBy,
      title: info.video_details.title || url,
      url: info.video_details.url || url,
    };
  }

  return {
    requestedBy,
    title: url,
    url,
  };
}

async function playNextSong(guildId) {
  const queue = getMusicQueue(guildId);
  const nextSong = queue.songs.shift();
  if (!nextSong) return;

  queue.current = nextSong;
  const stream = await play.stream(nextSong.url);
  const resource = createAudioResource(stream.stream, { inputType: stream.type });
  queue.player.play(resource);
  queue.connection?.subscribe(queue.player);

  const safeTitle = englishOnlyText(nextSong.title, "Track");
  await queue.textChannel?.send(bt(guildId, `Now playing: **${safeTitle}**`, `Now playing: **${safeTitle}**`)).catch(console.error);
}

async function ensureMusicConnection(interaction, queue) {
  const voiceChannel = interaction.member?.voice?.channel;
  if (!voiceChannel) {
    await interaction.editReply(bt(interaction.guild.id, "Join a voice channel to use music.", "צריך להיכנס לחדר קול כדי להשתמש במוזיקה."));
    return null;
  }

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId: interaction.guild.id,
    adapterCreator: interaction.guild.voiceAdapterCreator,
    selfDeaf: true,
  });

  queue.connection = connection;
  queue.textChannel = interaction.channel;
  connection.subscribe(queue.player);

  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5000),
      ]);
    } catch {
      connection.destroy();
      musicQueues.delete(interaction.guild.id);
    }
  });

  return connection;
}

async function handleMusicCommand(interaction) {
  if (!isFeatureEnabled(interaction.guild.id, "music")) {
    await interaction.reply({ content: bt(interaction.guild.id, "Music is disabled on this server.", "מערכת המוזיקה כבויה בשרת הזה."), flags: 64 });
    return;
  }

  const subcommand = interaction.options.getSubcommand();
  const queue = getMusicQueue(interaction.guild.id);

  if (subcommand === "play") {
    await interaction.deferReply();
    const url = interaction.options.getString("url", true);
    const connection = await ensureMusicConnection(interaction, queue);
    if (!connection) return;

    const song = await resolveSong(url, interaction.user.id).catch((error) => {
      console.error(error);
      return null;
    });

    if (!song) {
      await interaction.editReply(bt(interaction.guild.id, "I couldn't read that link.", "לא הצלחתי לקרוא את הקישור הזה."));
      return;
    }

    queue.songs.push(song);
    if (!queue.current && queue.player.state.status !== AudioPlayerStatus.Playing) {
      await playNextSong(interaction.guild.id);
      const safeTitle = englishOnlyText(song.title, "Track");
      await interaction.editReply(bt(interaction.guild.id, `Now playing: **${safeTitle}**`, `Now playing: **${safeTitle}**`));
    } else {
      const safeTitle = englishOnlyText(song.title, "Track");
      await interaction.editReply(bt(interaction.guild.id, `Added to the queue: **${safeTitle}**`, `Added to the queue: **${safeTitle}**`));
    }
    return;
  }

  if (subcommand === "queue") {
    const current = queue.current
      ? bt(interaction.guild.id, `Now playing: **${englishOnlyText(queue.current.title, "Track")}**`, `Now playing: **${englishOnlyText(queue.current.title, "Track")}**`)
      : bt(interaction.guild.id, "Nothing is playing right now.", "לא מתנגן כלום כרגע.");
    const songs = queue.songs.slice(0, 10).map((song, index) => `${index + 1}. ${englishOnlyText(song.title, "Track")}`).join("\n")
      || bt(interaction.guild.id, "The queue is empty.", "התור ריק.");
    await interaction.reply({ content: `${current}\n\n${songs}`, flags: 64 });
    return;
  }

  if (subcommand === "skip") {
    if (!queue.current) {
      await interaction.reply({ content: bt(interaction.guild.id, "There is no song to skip.", "אין שיר לדלג עליו."), flags: 64 });
      return;
    }

    queue.player.stop(true);
    await interaction.reply(bt(interaction.guild.id, "Skipped to the next song.", "דילגתי לשיר הבא."));
    return;
  }

  if (subcommand === "stop") {
    queue.songs = [];
    queue.current = null;
    queue.player.stop(true);
    await interaction.reply(bt(interaction.guild.id, "Stopped playback and cleared the queue.", "עצרתי את המוזיקה וניקיתי את התור."));
    return;
  }

  if (subcommand === "leave") {
    queue.songs = [];
    queue.current = null;
    queue.player.stop(true);
    const connection = queue.connection || getVoiceConnection(interaction.guild.id);
    connection?.destroy();
    musicQueues.delete(interaction.guild.id);
    await interaction.reply(bt(interaction.guild.id, "Left the voice channel.", "יצאתי מחדר הקול."));
  }
}

function buildHelpRequest(member, textChannel, voiceChannel) {
  const guildId = member.guild.id;
  const embed = new EmbedBuilder()
    .setColor(0xf17100)
    .setTitle(bt(guildId, "Help needed", "צריך עזרה"))
    .setDescription(bt(guildId, `${member} needs help in ${voiceChannel}.`, `${member} צריך עזרה בשיחה ${voiceChannel}.`))
    .addFields(
      { name: bt(guildId, "Status", "סטטוס"), value: bt(guildId, "Waiting for staff", "ממתין לצוות") },
      { name: bt(guildId, "Voice channel", "שיחת קול"), value: `${voiceChannel}` },
      { name: bt(guildId, "Request channel", "חדר בקשה"), value: `${textChannel}` },
    )
    .setTimestamp();

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(HELP_CLAIM_BUTTON_ID)
      .setLabel(bt(guildId, "Claim request", "לקחת טיפול"))
      .setStyle(ButtonStyle.Primary),
  );

  return { embeds: [embed], components: [row] };
}

function buildTicketPanelMessages(guildId) {
  const config = getGuildConfig(guildId);
  const ticketTypes = getTicketTypes(guildId);
  const chunks = [];
  for (let index = 0; index < ticketTypes.length; index += 25) {
    chunks.push(ticketTypes.slice(index, index + 25));
  }

  return chunks.map((chunk, chunkIndex) => {
    const embed = new EmbedBuilder()
      .setColor(0x8b2cff)
      .setTitle(chunks.length > 1
        ? `${localizedDefault(guildId, config.ticketPanelTitle, "Open tickets", "פתיחת טיקטים")} ${chunkIndex + 1}`
        : localizedDefault(guildId, config.ticketPanelTitle, "Open tickets", "פתיחת טיקטים"))
      .setDescription(localizedDefault(guildId, config.ticketPanelDescription,
        "Click the button to open a ticket for the staff.", "לחצו על הכפתור כדי לפתוח טיקט לצוות."));

    const files = [];
    if (config.ticketPanelImageUrl) {
      embed.setImage(config.ticketPanelImageUrl);
    } else if (fs.existsSync(TICKET_PANEL_IMAGE_PATH)) {
      embed.setImage(`attachment://${TICKET_PANEL_IMAGE_NAME}`);
      files.push({ attachment: TICKET_PANEL_IMAGE_PATH, name: TICKET_PANEL_IMAGE_NAME });
    }

    const rows = [];
    if (config.ticketPanelDisplayMode === "select") {
      rows.push(new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(TICKET_SELECT_MENU_ID)
          .setPlaceholder(bt(guildId, "Choose a ticket topic", "בחרו נושא לטיקט"))
          .addOptions(chunk.map((ticketType) => ({
            label: ticketType.buttonLabel.slice(0, 100),
            value: ticketType.id,
          }))),
      ));
    } else {
      for (let index = 0; index < chunk.length; index += 5) {
        rows.push(new ActionRowBuilder().addComponents(
          chunk.slice(index, index + 5).map((ticketType) => new ButtonBuilder()
            .setCustomId(ticketType.buttonId)
            .setLabel(ticketType.buttonLabel)
            .setStyle(getTicketButtonStyle(ticketType.buttonStyle))),
        ));
      }
    }

    return { embeds: [embed], components: rows, files };
  });
}

function buildTicketPanel(guildId) {
  return buildTicketPanelMessages(guildId)[0];
}

function buildVerifyPanel(guildId) {
  const config = getGuildConfig(guildId);
  const components = [
    { type: 10, content: localizedDefault(guildId, config.verifyText, "Click the button to get verified", "לחצו על הכפתור כדי לקבל גישה לשרת") },
  ];

  if (config.verifyImageUrl || VERIFY_IMAGE_URL) {
    components.push({ type: 12, items: [{ media: { url: config.verifyImageUrl || VERIFY_IMAGE_URL } }] });
  }

  components.push({
    type: 1,
    components: [
      {
        type: 2,
        custom_id: VERIFY_BUTTON_ID,
        label: localizedDefault(guildId, config.verifyButtonLabel, "Verify", "אימות").slice(0, 80),
        style: 3,
      },
    ],
  });

  return {
    flags: 32768,
    components: [
      {
        type: 17,
        components,
        accent_color: parseColor(config.verifyAccentColor, 0xf17100),
      },
    ],
  };
}

function buildTicketActionRow({ claimedBy, guildId } = {}) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(TICKET_CLAIM_BUTTON_ID)
      .setLabel(claimedBy
        ? bt(guildId, `Claimed by ${claimedBy}`, `נלקח על ידי ${claimedBy}`)
        : bt(guildId, "Claim ticket", "לקחת טיקט"))
      .setStyle(claimedBy ? ButtonStyle.Success : ButtonStyle.Primary)
      .setDisabled(Boolean(claimedBy)),
    new ButtonBuilder()
      .setCustomId(TICKET_CLOSE_BUTTON_ID)
      .setLabel(bt(guildId, "Close ticket", "סגור טיקט"))
      .setStyle(ButtonStyle.Secondary),
  );
}

function buildEditBattlePanel(guildId) {
  const config = getGuildConfig(guildId);
  const embed = new EmbedBuilder()
    .setColor(parseColor(config.privateChatPanelColor, 0x8b2cff))
    .setTitle(String(localizedDefault(guildId, config.privateChatPanelTitle, "Private Chat", "שיחה פרטית")).slice(0, 256))
    .setDescription(String(localizedDefault(guildId, config.privateChatPanelDescription,
      "Click the button, choose the person you want to invite, and ask them to invite you back. A private room opens only when both users invite each other.",
      "לחצו על הכפתור, בחרו משתמש להזמנה והמתינו לאישור. לאחר האישור ייפתח חדר פרטי לשניכם.")).slice(0, 4096));

  const files = [];
  if (/^https?:\/\//i.test(config.privateChatPanelImageUrl || "")) {
    embed.setImage(config.privateChatPanelImageUrl);
  } else if (fs.existsSync(EDIT_BATTLE_IMAGE_PATH)) {
    embed.setImage(`attachment://${EDIT_BATTLE_IMAGE_NAME}`);
    files.push({ attachment: EDIT_BATTLE_IMAGE_PATH, name: EDIT_BATTLE_IMAGE_NAME });
  }

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(EDIT_BATTLE_JOIN_BUTTON_ID)
      .setLabel(String(localizedDefault(guildId, config.privateChatButtonLabel, "Start Private Chat", "הזמן לשיחה פרטית")).slice(0, 80))
      .setStyle(getTicketButtonStyle(config.privateChatButtonStyle)),
    new ButtonBuilder()
      .setCustomId(RANDOM_PRIVATE_CHAT_BUTTON_ID)
      .setLabel(String(localizedDefault(guildId, config.privateChatRandomButtonLabel, "Random Private Chat", "התאמה אקראית")).slice(0, 80))
      .setStyle(getTicketButtonStyle(config.privateChatRandomButtonStyle)),
    new ButtonBuilder()
      .setCustomId(PRIVATE_CHAT_INVITATIONS_BUTTON_ID)
      .setLabel(String(localizedDefault(guildId, config.privateChatInvitationsButtonLabel, "My Invitations", "ההזמנות שלי")).slice(0, 80))
      .setStyle(ButtonStyle.Secondary),
  );

  return { embeds: [embed], components: [row], files };
}

async function createPrivateChatChannel(guild, parentId, firstUserId, secondUserId, { random = false } = {}) {
  const existingChannel = guild.channels.cache.find((channel) => {
    const userIds = getEditBattleUserIds(channel);
    return userIds.length === 2
      && userIds.includes(firstUserId)
      && userIds.includes(secondUserId);
  });
  if (existingChannel) return existingChannel;

  const permissionOverwrites = [
    { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
    {
      id: firstUserId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
      ],
    },
    {
      id: secondUserId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
      ],
    },
    {
      id: client.user.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.ReadMessageHistory,
      ],
    },
  ];

  const privateChannel = await guild.channels.create({
    name: `${random ? "random-chat" : "private-chat"}-${firstUserId.slice(-4)}-${secondUserId.slice(-4)}`,
    type: ChannelType.GuildText,
    parent: parentId || null,
    topic: `private-chat:${firstUserId}:${secondUserId}`,
    permissionOverwrites,
  }).catch((error) => {
    console.error("Could not create random private chat:", error);
    return null;
  });

  if (!privateChannel) return null;

  const closeCommand = `!${getPrivateChatCloseCommand(guild.id)}`;
  const embed = new EmbedBuilder()
    .setColor(0x8b2cff)
    .setTitle(random ? bt(guild.id, "Random Private Chat", "שיחה פרטית אקראית") : bt(guild.id, "Private Chat Opened", "השיחה הפרטית נפתחה"))
    .setDescription(random
      ? bt(guild.id,
        `<@${firstUserId}> and <@${secondUserId}> were matched randomly. Only you two can see and write in this room.\n\nTo close it automatically, both users must type \`${closeCommand}\`.`,
        `<@${firstUserId}> ו־<@${secondUserId}> הותאמתם באופן אקראי. רק שניכם יכולים לראות ולכתוב בחדר הזה.\n\nכדי לסגור אותו אוטומטית, שניכם צריכים לכתוב \`${closeCommand}\`.`)
      : bt(guild.id,
        `<@${firstUserId}> and <@${secondUserId}>, the invitation was accepted. Only you two can see and write in this room.\n\nTo close it automatically, both users must type \`${closeCommand}\`.`,
        `<@${firstUserId}> ו־<@${secondUserId}>, ההזמנה אושרה. רק שניכם יכולים לראות ולכתוב בחדר הזה.\n\nכדי לסגור אותו אוטומטית, שניכם צריכים לכתוב \`${closeCommand}\`.`))
    .setTimestamp();

  await privateChannel.send({
    content: `<@${firstUserId}> <@${secondUserId}>`,
    embeds: [embed],
  });

  return privateChannel;
}

function buildPrivateChatChooseVideoRow(session) {
  return new ActionRowBuilder().addComponents(session.participants.map((userId) => {
    const label = `${botText(session.guildId, "Choose", "בחרו")} ${session.participantLabels[userId]}`.slice(0, 80);
    return new ButtonBuilder()
      .setCustomId(`${PRIVATE_CHAT_CHOOSE_VIDEO_PREFIX}${userId}`)
      .setLabel(label)
      .setStyle(ButtonStyle.Primary);
  }));
}

async function startPrivateChatBattleVote(channel) {
  if (privateChatBattleSessions.has(channel.id) || privateChatBattleStarting.has(channel.id)) return;
  const participants = getEditBattleUserIds(channel);
  if (participants.length !== 2) return;

  privateChatBattleStarting.add(channel.id);
  try {
    const { privateChatResultsChannelId } = getGuildConfig(channel.guild.id);
    if (!privateChatResultsChannelId) {
      await channel.send(bt(channel.guild.id,
        "The server admin must choose a battle poll channel in the website before this room can close. After saving, both users should type the close command again.",
        "מנהל השרת צריך לבחור באתר חדר לסקר הקרב לפני שאפשר לסגור את החדר. אחרי השמירה, שניכם צריכים לכתוב שוב את פקודת הסגירה."));
      finishVotesByChannel.delete(channel.id);
      return;
    }

    const pollChannel = await channel.guild.channels.fetch(privateChatResultsChannelId).catch(() => null);
    if (!pollChannel?.isTextBased() || typeof pollChannel.send !== "function") {
      await channel.send(bt(channel.guild.id,
        "The selected battle poll channel is unavailable. Ask a server admin to choose a text channel in the website; then both users should type the close command again.",
        "חדר סקר הקרב שנבחר לא זמין. בקשו ממנהל השרת לבחור באתר חדר טקסט אחר, ואז שניכם צריכים לכתוב שוב את פקודת הסגירה."));
      finishVotesByChannel.delete(channel.id);
      return;
    }

    const videos = collectPrivateChatVideos(await fetchAllMessages(channel));
    if (videos.length < 2) {
      await channel.send(bt(channel.guild.id,
        "At least two video links or video files must be posted here before the battle can be closed. Send the edits, then both users should type the close command again.",
        "צריך לשלוח כאן לפחות שני סרטונים או קישורים לסרטונים לפני סגירת הקרב. שלחו את האדיטים, ואז שניכם צריכים לכתוב שוב את פקודת הסגירה."));
      finishVotesByChannel.delete(channel.id);
      return;
    }

    const members = await Promise.all(participants.map((userId) => channel.guild.members.fetch(userId).catch(() => null)));
    const participantLabels = Object.fromEntries(participants.map((userId, index) => {
      const member = members[index];
      return [userId, member?.displayName || member?.user?.username || `Player ${index + 1}`];
    }));
    const session = {
      guildId: channel.guild.id,
      channelId: channel.id,
      resultsChannelId: pollChannel.id,
      participants,
      participantLabels,
      videos,
      selections: {},
      pollSending: false,
      pollSent: false,
    };
    privateChatBattleSessions.set(channel.id, session);

    await channel.send({
      content: bt(channel.guild.id,
        "Both users are done. Each person must use the button with their name and privately choose their own edit. You must choose different videos; this room will stay open until both choices are valid.",
        "שניכם סיימתם. כל אחד צריך ללחוץ על הכפתור עם השם שלו ולבחור בפרטי את האדיט שלו. חייבים לבחור שני סרטונים שונים; החדר יישאר פתוח עד ששתי הבחירות יהיו תקינות."),
      components: [buildPrivateChatChooseVideoRow(session)],
    });
  } catch (error) {
    console.error("Could not start private chat battle vote:", error);
    privateChatBattleSessions.delete(channel.id);
    finishVotesByChannel.delete(channel.id);
    await channel.send(bt(channel.guild.id,
      "I could not start the battle vote. Check the bot permissions and the configured poll channel, then both users can type the close command again.",
      "לא הצלחתי להתחיל את סקר הקרב. בדקו את הרשאות הבוט ואת חדר הסקר שנבחר, ואז שניכם יכולים לכתוב שוב את פקודת הסגירה.")).catch(console.error);
  } finally {
    privateChatBattleStarting.delete(channel.id);
  }
}

async function publishPrivateChatBattlePoll(session, guild) {
  if (session.pollSent || session.pollSending) return false;
  session.pollSending = true;

  try {
    const updatedResultsChannelId = getGuildConfig(session.guildId).privateChatResultsChannelId;
    if (updatedResultsChannelId) session.resultsChannelId = updatedResultsChannelId;
    const pollChannel = await guild.channels.fetch(session.resultsChannelId).catch(() => null);
    if (!pollChannel?.isTextBased() || typeof pollChannel.send !== "function") {
      throw new Error("The configured battle poll channel is not available.");
    }

    const selectedVideos = session.participants.map((userId) => ({
      userId,
      video: session.videos.find((candidate) => candidate.id === session.selections[userId]),
    }));
    if (selectedVideos.some((entry) => !entry.video)) throw new Error("Both participants must choose a video.");
    if (selectedVideos[0].video.id === selectedVideos[1].video.id) throw new Error("Participants must choose different videos.");

    const intro = bt(session.guildId,
      `Battle vote: <@${session.participants[0]}> vs <@${session.participants[1]}>. Vote for the winner below.`,
      `סקר הקרב: <@${session.participants[0]}> מול <@${session.participants[1]}>. הצביעו למנצח למטה.`);
    const videoLines = selectedVideos.map(({ userId, video }) =>
      `${botText(session.guildId, "Edit chosen by", "האדיט שנבחר על ידי")} <@${userId}>:\n${video.url}`);
    let pollContent = `${intro}\n\n${videoLines.join("\n\n")}`;
    if (pollContent.length > 1950) {
      for (const videoLine of videoLines) {
        await pollChannel.send({ content: videoLine, allowedMentions: { users: [] } });
      }
      pollContent = intro;
    }

    const answerLabels = session.participants.map((userId, index) =>
      `${index + 1}. ${session.participantLabels[userId]}`.slice(0, 55));
    await pollChannel.send({
      content: pollContent,
      poll: {
        question: { text: botText(session.guildId, "Who won this battle?", "מי ניצח בקרב הזה?") },
        answers: answerLabels.map((text) => ({ text })),
        duration: 24,
        allowMultiselect: false,
      },
      allowedMentions: { users: session.participants },
    });

    session.pollSent = true;
    const privateChannel = await guild.channels.fetch(session.channelId).catch(() => null);
    if (privateChannel) {
      await scheduleChannelClose(privateChannel, bt(session.guildId,
        "Both edit choices were confirmed and the winner poll was posted. This room will close in 5 seconds.",
        "שתי בחירות האדיטים אושרו וסקר המנצח פורסם. החדר ייסגר בעוד 5 שניות."));
    }
    return true;
  } catch (error) {
    console.error("Could not post private chat battle poll:", error);
    const privateChannel = await guild.channels.fetch(session.channelId).catch(() => null);
    await privateChannel?.send(bt(session.guildId,
      "I could not post the poll. The room will stay open. Ask an admin to check the selected channel and bot permissions, then type the close command again to retry.",
      "לא הצלחתי לפרסם את הסקר ולכן החדר יישאר פתוח. בקשו ממנהל לבדוק את חדר הסקר ואת הרשאות הבוט, ואז כתבו שוב את פקודת הסגירה כדי לנסות מחדש.")).catch(console.error);
    return false;
  } finally {
    session.pollSending = false;
  }
}

async function sendFreshPanels(guild, channel) {
  const { features, editBattlePanelChannelId } = getGuildConfig(guild.id);
  const sentPanels = [];

  if (features.verify) {
    await channel.send(buildVerifyPanel(guild.id));
    sentPanels.push(botText(guild.id, "Verify", "אימות"));
  }

  if (features.tickets) {
    for (const panel of buildTicketPanelMessages(guild.id)) {
      await channel.send(panel);
    }
    sentPanels.push(botText(guild.id, "Tickets", "טיקטים"));
  }

  if (features.editBattles) {
    const editBattleChannel = await guild.channels.fetch(editBattlePanelChannelId).catch(() => null);
    const targetChannel = editBattleChannel?.isTextBased() ? editBattleChannel : channel;
    await targetChannel.send(buildEditBattlePanel(guild.id));
    sentPanels.push(botText(guild.id, "Private Chat", "שיחה פרטית"));
  }

  return sentPanels;
}

async function syncSlashCommands() {
  if (!CLIENT_ID || !DISCORD_TOKEN) return;

  const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
  await rest.put(Routes.applicationCommands(CLIENT_ID), { body: buildSlashCommands() });
  console.log("Slash commands synced.");
}

function buildTicketTopic(ticketType, userId, ticketNumber) {
  return `ticket:${ticketType.channelPrefix}:${userId}:number:${ticketNumber}`;
}

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag} (${APP_VERSION})`);
  console.log(`Premium guilds: ${readPremiumGuildIds().join(",") || "none"}`);
  syncSlashCommands().catch((error) => {
    console.error("Slash command sync failed:", error);
  });
  checkGiveaways().catch(console.error);
  setInterval(() => {
    checkGiveaways().catch(console.error);
  }, 30000);
});

client.on(Events.GuildMemberAdd, async (member) => {
  const config = getGuildConfig(member.guild.id);
  const { features, welcomeChannelId, welcomeTitle, welcomeMessage, welcomeColor, welcomeImageUrl } = config;
  if (!features.welcome || !welcomeChannelId) return;

  const channel = await member.guild.channels.fetch(welcomeChannelId).catch(() => null);
  if (!channel || !channel.isTextBased()) return;

  const embed = new EmbedBuilder()
    .setColor(parseColor(welcomeColor))
    .setTitle(localizedDefault(member.guild.id, welcomeTitle, "Welcome!", "ברוכים הבאים!"))
    .setDescription(formatTemplate(
      localizedDefault(member.guild.id, welcomeMessage, "Hey {user}, welcome to **{server}**.", "היי {user}, ברוך הבא ל־**{server}**."),
      member,
    ))
    .setThumbnail(member.user.displayAvatarURL({ size: 128 }))
    .setTimestamp();

  if (isPremiumGuild(member.guild.id) && welcomeImageUrl) {
    embed.setImage(welcomeImageUrl);
  }

  await channel.send({ embeds: [embed] }).catch(console.error);
});

client.on(Events.MessageCreate, async (message) => {
  if (await handleModeration(message)) return;

  const isPrivateChat = getEditBattleUserIds(message.channel).length === 2;
  const privateChatCloseCommand = isPrivateChat && message.guild
    ? `!${getPrivateChatCloseCommand(message.guild.id)}`
    : "";
  const normalizedMessage = message.content.trim().toLowerCase();
  const isCloseCommand = isPrivateChat
    ? normalizedMessage === privateChatCloseCommand
    : ["!סיימתי", "!done"].includes(normalizedMessage);
  if (!message.author.bot && isCloseCommand) {
    const requiredUserIds = getFinishRequiredUserIds(message.channel);
    if (!requiredUserIds.includes(message.author.id)) return;

    const finishVotes = finishVotesByChannel.get(message.channel.id) ?? new Set();
    finishVotes.add(message.author.id);
    finishVotesByChannel.set(message.channel.id, finishVotes);

    if (requiredUserIds.every((userId) => finishVotes.has(userId))) {
      if (isPrivateChat) {
        const battleSession = privateChatBattleSessions.get(message.channel.id);
        if (!battleSession) {
          await startPrivateChatBattleVote(message.channel);
        } else if (battleSession.participants.every((userId) => battleSession.selections[userId])) {
          await publishPrivateChatBattlePoll(battleSession, message.guild);
        } else {
          await message.reply(bt(message.guild.id,
            "Choose your video using the button above. The room cannot close until both users choose different videos.",
            "בחרו את הסרטון שלכם באמצעות הכפתור שמעל. אי אפשר לסגור את החדר עד ששניכם תבחרו סרטונים שונים.")).catch(console.error);
        }
      } else {
        await scheduleChannelClose(message.channel, bt(message.guild.id,
          "Both users typed the close command. This room will close automatically in 5 seconds.",
          "שני המשתמשים כתבו את פקודת הסגירה. החדר ייסגר אוטומטית בעוד 5 שניות."));
      }
    } else {
      await message.reply(bt(message.guild.id,
        `Marked you as finished. Waiting for the other user to type \`${isPrivateChat ? privateChatCloseCommand : "!done"}\`.`,
        `Marked you as finished. Waiting for the other user to type \`${isPrivateChat ? privateChatCloseCommand : "!done"}\`.`)).catch(console.error);
    }
    return;
  }

  if (!message.author.bot && ["!חדש-כפתורים", "!refresh-panels"].includes(message.content.trim().toLowerCase())) {
    if (!message.member?.permissions?.has(PermissionFlagsBits.ManageGuild)) {
      await message.reply(bt(message.guild.id, "Only a server manager can refresh the panels.", "רק מי שיש לו Manage Server יכול לחדש את הכפתורים.")).catch(console.error);
      return;
    }

    await sendFreshPanels(message.guild, message.channel).catch(console.error);

    await message.reply(bt(message.guild.id, "I refreshed the active panels for this server.", "חידשתי את הכפתורים הפעילים לשרת הזה.")).catch(console.error);
    return;
  }

  if (message.author.bot || message.content.toLowerCase() !== "!help") return;
  if (!isFeatureEnabled(message.guild.id, "help")) return;

  const voiceChannel = message.member?.voice?.channel;
  if (!voiceChannel) {
    await message.reply(bt(message.guild.id, "Join a voice channel before using `!help`.", "צריך להיות בשיחת קול כדי לכתוב `!help`. ")).catch(console.error);
    return;
  }

  await message.reply(buildHelpRequest(message.member, message.channel, voiceChannel)).catch(console.error);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isChatInputCommand() && interaction.commandName === "music") {
    await handleMusicCommand(interaction);
    return;
  }

  if (interaction.isChatInputCommand() && interaction.commandName === "help") {
    if (!isFeatureEnabled(interaction.guild.id, "help")) {
      await interaction.reply({ content: bt(interaction.guild.id, "Help is disabled on this server.", "מערכת העזרה כבויה בשרת הזה."), flags: 64 });
      return;
    }

    const voiceChannel = interaction.member?.voice?.channel;
    if (!voiceChannel) {
      await interaction.reply({
        content: bt(interaction.guild.id, "Join a voice channel before using `!help`.", "צריך להיות בשיחת קול כדי לכתוב `!help`."),
        flags: 64,
      });
      return;
    }

    await interaction.channel.send(buildHelpRequest(interaction.member, interaction.channel, voiceChannel));
    await interaction.reply({ content: bt(interaction.guild.id, "Your request was sent to the staff.", "הבקשה נשלחה לצוות."), flags: 64 });
    return;
  }

  if (interaction.isChatInputCommand() && interaction.commandName === "setup-ticket") {
    if (!isFeatureEnabled(interaction.guild.id, "tickets")) {
      await interaction.reply({ content: bt(interaction.guild.id, "Tickets are disabled on this server.", "מערכת הטיקטים כבויה בשרת הזה."), flags: 64 });
      return;
    }

    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: bt(interaction.guild.id, "You need Manage Server permission to use this.", "נדרשת הרשאת ניהול שרת כדי להשתמש בזה."), flags: 64 });
      return;
    }

    setGuildConfig(interaction.guild.id, { ticketPanelChannelId: interaction.channel.id });

    for (const panel of buildTicketPanelMessages(interaction.guild.id)) {
      await interaction.channel.send(panel);
    }
    await interaction.reply({ content: bt(interaction.guild.id, "Ticket panel posted.", "פאנל הטיקטים נשלח."), flags: 64 });
    return;
  }

  if (interaction.isChatInputCommand() && ["setup-edit-battle", "setup-private-chat"].includes(interaction.commandName)) {
    if (!isFeatureEnabled(interaction.guild.id, "editBattles")) {
      await interaction.reply({ content: bt(interaction.guild.id, "Private Chat is disabled on this server.", "השיחה הפרטית כבויה בשרת הזה."), flags: 64 });
      return;
    }

    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: bt(interaction.guild.id, "You need Manage Server permission to use this.", "נדרשת הרשאת ניהול שרת כדי להשתמש בזה."), flags: 64 });
      return;
    }

    await interaction.channel.send(buildEditBattlePanel(interaction.guild.id));
    await interaction.reply({ content: bt(interaction.guild.id, "Private Chat panel posted.", "פאנל השיחה הפרטית נשלח."), flags: 64 });
    return;
  }

  if (interaction.isChatInputCommand() && interaction.commandName === "setup-verify") {
    if (!isFeatureEnabled(interaction.guild.id, "verify")) {
      await interaction.reply({ content: bt(interaction.guild.id, "Verification is disabled on this server.", "מערכת האימות כבויה בשרת הזה."), flags: 64 });
      return;
    }

    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: bt(interaction.guild.id, "You need Manage Server permission to use this.", "נדרשת הרשאת ניהול שרת כדי להשתמש בזה."), flags: 64 });
      return;
    }

    setGuildConfig(interaction.guild.id, { verifyPanelChannelId: interaction.channel.id });
    await interaction.channel.send(buildVerifyPanel(interaction.guild.id));

    await interaction.reply({ content: bt(interaction.guild.id, "Verification panel posted.", "פאנל האימות נשלח."), flags: 64 });
    return;
  }

  if (interaction.isButton() && interaction.customId === EDIT_BATTLE_JOIN_BUTTON_ID) {
    if (!isFeatureEnabled(interaction.guild.id, "editBattles")) {
      await interaction.reply({ content: bt(interaction.guild.id, "Private Chat is disabled on this server.", "השיחה הפרטית כבויה בשרת הזה."), flags: 64 });
      return;
    }

    await interaction.reply({
      content: bt(interaction.guild.id,
        "Choose a user to invite. A private room opens after they accept your invitation.",
        "בחרו משתמש להזמנה. חדר פרטי ייפתח לאחר שהוא יאשר את ההזמנה."),
      components: [
        new ActionRowBuilder().addComponents(
          new UserSelectMenuBuilder()
            .setCustomId(PRIVATE_CHAT_USER_SELECT_ID)
            .setPlaceholder(bt(interaction.guild.id, "Choose a user", "בחרו משתמש"))
            .setMinValues(1)
            .setMaxValues(1),
        ),
      ],
      flags: 64,
    });
    return;
  }

  if (interaction.isButton() && interaction.customId === RANDOM_PRIVATE_CHAT_BUTTON_ID) {
    if (!isFeatureEnabled(interaction.guild.id, "editBattles")) {
      await interaction.reply({ content: bt(interaction.guild.id, "Private Chat is disabled on this server.", "השיחה הפרטית כבויה בשרת הזה."), flags: 64 });
      return;
    }

    const guildId = interaction.guild.id;
    const userId = interaction.user.id;
    const queue = randomPrivateChatQueues.get(guildId) ?? [];
    randomPrivateChatQueues.set(guildId, queue);

    const ownQueueIndex = queue.indexOf(userId);
    if (ownQueueIndex !== -1) {
      queue.splice(ownQueueIndex, 1);
      if (!queue.length) randomPrivateChatQueues.delete(guildId);
      await interaction.reply({ content: bt(guildId, "You left the random match queue.", "יצאת מההמתנה להתאמה אקראית."), flags: 64 });
      return;
    }

    let matchedUserId = null;
    while (queue.length && !matchedUserId) {
      const candidateId = queue.shift();
      if (candidateId === userId) continue;
      const candidate = await interaction.guild.members.fetch(candidateId).catch(() => null);
      if (candidate && !candidate.user.bot) matchedUserId = candidateId;
    }

    if (!queue.length) randomPrivateChatQueues.delete(guildId);

    if (!matchedUserId) {
      queue.push(userId);
      randomPrivateChatQueues.set(guildId, queue);
      await interaction.reply({
        content: bt(guildId,
          "You are in the queue. A private room will open when another user joins.",
          "נכנסת להמתנה. ברגע שמשתמש נוסף ילחץ על הכפתור ייפתח לכם חדר פרטי."),
        flags: 64,
      });
      return;
    }

    await interaction.deferReply({ flags: 64 });
    const privateChannel = await createPrivateChatChannel(
      interaction.guild,
      interaction.channel.parentId,
      matchedUserId,
      userId,
      { random: true },
    );

    if (!privateChannel) {
      queue.unshift(matchedUserId);
      randomPrivateChatQueues.set(guildId, queue);
      await interaction.editReply(bt(guildId, "I couldn't open a private room. Check that the bot has Manage Channels permission.", "לא הצלחתי לפתוח חדר פרטי. צריך לבדוק שלבוט יש הרשאת Manage Channels."));
      return;
    }

    await interaction.editReply(bt(guildId, `Match found! Your private room: ${privateChannel}`, `נמצאה התאמה! החדר הפרטי שלכם: ${privateChannel}`));
    return;
  }

  if (interaction.isButton() && interaction.customId === PRIVATE_CHAT_INVITATIONS_BUTTON_ID) {
    if (!isFeatureEnabled(interaction.guild.id, "editBattles")) {
      await interaction.reply({ content: bt(interaction.guild.id, "Private Chat is disabled on this server.", "השיחה הפרטית כבויה בשרת הזה."), flags: 64 });
      return;
    }

    const guildInvites = privateChatInvites.get(interaction.guild.id) ?? new Map();
    const invitations = [...guildInvites.entries()]
      .filter(([, targetId]) => targetId === interaction.user.id)
      .slice(0, 5);

    if (!invitations.length) {
      await interaction.reply({ content: bt(interaction.guild.id, "You don't have any pending Private Chat invitations.", "אין לך הזמנות ממתינות לשיחה פרטית."), flags: 64 });
      return;
    }

    const rows = invitations.map(([inviterId]) => new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${PRIVATE_CHAT_ACCEPT_PREFIX}${inviterId}`)
        .setLabel(bt(interaction.guild.id, `Accept ${inviterId.slice(-4)}`, `אישור ${inviterId.slice(-4)}`))
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`${PRIVATE_CHAT_DECLINE_PREFIX}${inviterId}`)
        .setLabel(bt(interaction.guild.id, `Decline ${inviterId.slice(-4)}`, `דחייה ${inviterId.slice(-4)}`))
        .setStyle(ButtonStyle.Danger),
    ));

    const invitationList = invitations
      .map(([inviterId]) => `• <@${inviterId}>`)
      .join("\n");
    await interaction.reply({
      content: `${bt(interaction.guild.id, "Your pending Private Chat invitations:", "ההזמנות הממתינות שלך לשיחה פרטית:")}\n${invitationList}`,
      components: rows,
      flags: 64,
    });
    return;
  }

  if (interaction.isButton() && interaction.customId.startsWith(PRIVATE_CHAT_DECLINE_PREFIX)) {
    const inviterId = interaction.customId.slice(PRIVATE_CHAT_DECLINE_PREFIX.length);
    const guildInvites = privateChatInvites.get(interaction.guild.id) ?? new Map();
    if (guildInvites.get(inviterId) !== interaction.user.id) {
      await interaction.reply({ content: bt(interaction.guild.id, "This invitation is no longer available.", "ההזמנה הזאת כבר לא זמינה."), flags: 64 });
      return;
    }

    guildInvites.delete(inviterId);
    if (!guildInvites.size) privateChatInvites.delete(interaction.guild.id);
    await interaction.update({
      content: bt(interaction.guild.id, `Invitation from <@${inviterId}> declined.`, `דחית את ההזמנה של <@${inviterId}>.`),
      components: [],
    });
    return;
  }

  if (interaction.isButton() && interaction.customId.startsWith(PRIVATE_CHAT_ACCEPT_PREFIX)) {
    const inviterId = interaction.customId.slice(PRIVATE_CHAT_ACCEPT_PREFIX.length);
    const guildInvites = privateChatInvites.get(interaction.guild.id) ?? new Map();
    if (guildInvites.get(inviterId) !== interaction.user.id) {
      await interaction.reply({ content: bt(interaction.guild.id, "This invitation is no longer available.", "ההזמנה הזאת כבר לא זמינה."), flags: 64 });
      return;
    }

    const inviter = await interaction.guild.members.fetch(inviterId).catch(() => null);
    if (!inviter || inviter.user.bot) {
      guildInvites.delete(inviterId);
      await interaction.update({ content: bt(interaction.guild.id, "The user who sent this invitation is no longer available.", "המשתמש ששלח את ההזמנה כבר לא זמין."), components: [] });
      return;
    }

    await interaction.deferUpdate();
    const privateChannel = await createPrivateChatChannel(
      interaction.guild,
      interaction.channel.parentId,
      inviterId,
      interaction.user.id,
    );

    if (!privateChannel) {
      await interaction.editReply({
        content: bt(interaction.guild.id, "I couldn't open the private chat. Check that the bot has Manage Channels permission.", "לא הצלחתי לפתוח שיחה פרטית. צריך לבדוק שלבוט יש הרשאת Manage Channels."),
        components: [],
      });
      return;
    }

    guildInvites.delete(inviterId);
    if (!guildInvites.size) privateChatInvites.delete(interaction.guild.id);
    await interaction.editReply({
      content: bt(interaction.guild.id, `Invitation accepted. Your private chat: ${privateChannel}`, `אישרת את ההזמנה. השיחה הפרטית שלכם: ${privateChannel}`),
      components: [],
    });
    return;
  }

  if (interaction.isUserSelectMenu() && interaction.customId === PRIVATE_CHAT_USER_SELECT_ID) {
    if (!isFeatureEnabled(interaction.guild.id, "editBattles")) {
      await interaction.reply({ content: bt(interaction.guild.id, "Private Chat is disabled on this server.", "השיחה הפרטית כבויה בשרת הזה."), flags: 64 });
      return;
    }

    const inviterId = interaction.user.id;
    const targetId = interaction.values[0];
    if (targetId === inviterId) {
      await interaction.reply({ content: bt(interaction.guild.id, "Choose someone else. You can't invite yourself.", "צריך לבחור משתמש אחר, אי אפשר להזמין את עצמך."), flags: 64 });
      return;
    }

    const targetMember = await interaction.guild.members.fetch(targetId).catch(() => null);
    if (!targetMember || targetMember.user.bot) {
      await interaction.reply({ content: bt(interaction.guild.id, "Choose a server member who is still here.", "צריך לבחור משתמש שנמצא בשרת."), flags: 64 });
      return;
    }

    const guildInvites = privateChatInvites.get(interaction.guild.id) ?? new Map();
    privateChatInvites.set(interaction.guild.id, guildInvites);
    guildInvites.set(inviterId, targetId);

    await interaction.reply({
      content: bt(interaction.guild.id,
        `Invitation sent to <@${targetId}>. They can open **My Invitations** in the Private Chat panel to accept or decline it.`,
        `ההזמנה נשלחה אל <@${targetId}>. הוא יכול לפתוח את **ההזמנות שלי** בפאנל Private Chat ולאשר או לדחות אותה.`),
      flags: 64,
    });
    return;
  }

  if (interaction.isButton() && interaction.customId.startsWith(PRIVATE_CHAT_CHOOSE_VIDEO_PREFIX)) {
    const requestedUserId = interaction.customId.slice(PRIVATE_CHAT_CHOOSE_VIDEO_PREFIX.length);
    const session = privateChatBattleSessions.get(interaction.channelId);
    if (!session || session.pollSent || !session.participants.includes(interaction.user.id)) {
      await interaction.reply({ content: bt(interaction.guild.id, "This battle selection is no longer available.", "בחירת הסרטון לקרב הזה כבר לא זמינה."), flags: 64 });
      return;
    }
    if (requestedUserId !== interaction.user.id) {
      await interaction.reply({ content: bt(interaction.guild.id, "Use the button with your own name.", "צריך ללחוץ על הכפתור עם השם שלך."), flags: 64 });
      return;
    }
    if (session.selections[requestedUserId]) {
      await interaction.reply({ content: bt(interaction.guild.id, "Your choice is saved. The other participant still needs to choose.", "הבחירה שלך נשמרה. המשתתף השני עדיין צריך לבחור."), flags: 64 });
      return;
    }
    await interaction.reply({
      content: bt(interaction.guild.id, "Choose your edit. Videos already selected by the other participant are excluded.", "בחרו את האדיט שלכם. סרטון שהמשתתף השני כבר בחר לא יופיע באפשרויות."),
      components: buildPrivateChatVideoSelectionComponents(session, requestedUserId),
      flags: 64,
    });
    return;
  }

  if (interaction.isButton() && interaction.customId.startsWith(PRIVATE_CHAT_VIDEO_PAGE_PREFIX)) {
    const [channelId, userId, pageValue] = interaction.customId.slice(PRIVATE_CHAT_VIDEO_PAGE_PREFIX.length).split(":");
    const session = privateChatBattleSessions.get(channelId);
    if (!session || session.pollSent || interaction.channelId !== channelId || interaction.user.id !== userId) {
      await interaction.reply({ content: bt(interaction.guild.id, "This video list is no longer available.", "רשימת הסרטונים כבר לא זמינה."), flags: 64 });
      return;
    }
    await interaction.update({
      content: bt(interaction.guild.id, "Choose your edit. Videos already selected by the other participant are excluded.", "בחרו את האדיט שלכם. סרטון שהמשתתף השני כבר בחר לא יופיע באפשרויות."),
      components: buildPrivateChatVideoSelectionComponents(session, userId, Number(pageValue)),
    });
    return;
  }

  if (interaction.isStringSelectMenu() && interaction.customId.startsWith(PRIVATE_CHAT_VIDEO_SELECT_PREFIX)) {
    const [channelId, userId] = interaction.customId.slice(PRIVATE_CHAT_VIDEO_SELECT_PREFIX.length).split(":");
    const session = privateChatBattleSessions.get(channelId);
    if (!session || session.pollSent || interaction.channelId !== channelId || interaction.user.id !== userId || !session.participants.includes(userId)) {
      await interaction.reply({ content: bt(interaction.guild.id, "This video selection is no longer available.", "בחירת הסרטון כבר לא זמינה."), flags: 64 });
      return;
    }
    if (session.selections[userId]) {
      await interaction.update({ content: bt(interaction.guild.id, "Your choice is already saved.", "הבחירה שלך כבר נשמרה."), components: [] });
      return;
    }

    const selectedVideoId = interaction.values[0];
    const otherUserId = session.participants.find((participantId) => participantId !== userId);
    if (session.selections[otherUserId] === selectedVideoId) {
      await interaction.update({
        content: bt(interaction.guild.id, "That video was already chosen by the other participant. Choose a different one.", "המשתתף השני כבר בחר את הסרטון הזה. בחרו סרטון אחר."),
        components: buildPrivateChatVideoSelectionComponents(session, userId),
      });
      return;
    }

    const selectedVideo = session.videos.find((video) => video.id === selectedVideoId);
    if (!selectedVideo) {
      await interaction.update({ content: bt(interaction.guild.id, "That video is not available. Open the list again and choose another.", "הסרטון הזה לא זמין. פתחו שוב את הרשימה ובחרו סרטון אחר."), components: [] });
      return;
    }

    session.selections[userId] = selectedVideoId;
    await interaction.update({
      content: bt(interaction.guild.id, "Your edit was saved privately. The battle room stays open until the other participant chooses a different video.", "האדיט שלך נשמר בפרטי. חדר הקרב יישאר פתוח עד שהמשתתף השני יבחר סרטון אחר."),
      components: [],
    });

    if (session.participants.every((participantId) => session.selections[participantId])) {
      await publishPrivateChatBattlePoll(session, interaction.guild);
    }
    return;
  }

  const ticketType = interaction.isButton()
    ? getTicketTypeByButton(interaction.customId, interaction.guild.id)
    : (interaction.isStringSelectMenu() && interaction.customId === TICKET_SELECT_MENU_ID
      ? getTicketTypeById(interaction.values[0], interaction.guild.id)
      : null);
  if (ticketType) {
    const config = getGuildConfig(interaction.guild.id);
    const { features, ticketCategoryId, staffRoleIds } = config;
    const validStaffRoleIds = getValidRoleIds(interaction.guild, staffRoleIds);

    if (!features.tickets) {
      await interaction.reply({ content: bt(interaction.guild.id, "This ticket type is currently disabled.", "סוג הטיקט הזה כבוי כרגע."), flags: 64 });
      return;
    }

    if (!canOpenTicket(interaction.member)) {
      await interaction.reply({
        content: bt(interaction.guild.id, "You need the required role to open a ticket.", "רק מי שיש לו את הרול המתאים יכול לפתוח טיקט."),
        flags: 64,
      });
      return;
    }

    await interaction.deferReply({ flags: 64 });

    if (!await botCanManageChannels(interaction.guild)) {
      await interaction.editReply(bt(interaction.guild.id, "I don't have Manage Channels permission. Give the bot Manage Channels or Administrator.", "אין לי הרשאת Manage Channels בשרת הזה. צריך לתת לבוט Manage Channels או Administrator."));
      return;
    }

    const parentCategoryId = await getOrCreateTicketCategory(interaction.guild, ticketCategoryId).catch(async (error) => {
      console.error(error);
      await interaction.editReply(bt(interaction.guild.id, "I couldn't create the Tickets category. Check that the bot has Manage Channels permission.", "לא הצלחתי ליצור קטגוריית טיקטים. תבדקו שלבוט יש הרשאת Manage Channels בשרת הזה."));
      return null;
    });

    if (!parentCategoryId) return;

    const ticketNumber = Number(config.ticketCounter || 0) + 1;
    setGuildConfig(interaction.guild.id, { ticketCounter: ticketNumber });
    const ticketTopic = buildTicketTopic(ticketType, interaction.user.id, ticketNumber);

    const permissionOverwrites = [
      { id: interaction.guild.id, deny: [PermissionFlagsBits.ViewChannel] },
      {
        id: interaction.user.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
        ],
      },
      {
        id: client.user.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.ReadMessageHistory,
        ],
      },
      ...validStaffRoleIds.map((roleId) => ({
        id: roleId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
        ],
      })),
    ];

    const ticketChannel = await createTicketChannel(interaction.guild, {
      name: buildTicketChannelName(config, ticketType, interaction.user, ticketNumber).slice(0, 90),
      type: ChannelType.GuildText,
      parent: parentCategoryId,
      topic: ticketTopic,
      permissionOverwrites,
    }).catch(async (error) => {
      console.error(error);
      await interaction.editReply(bt(interaction.guild.id,
        `I couldn't open the ticket, even without a category. Error code: ${error.code || "unknown"}. Check that the bot has Administrator or Manage Channels.`,
        `לא הצלחתי לפתוח טיקט גם בלי קטגוריה. קוד שגיאה: ${error.code || "unknown"}. תבדקו שלבוט יש Administrator או Manage Channels בשרת הזה.`));
      return null;
    });

    if (!ticketChannel) return;

    const embed = new EmbedBuilder()
      .setColor(0xf17100)
      .setTitle(ticketType.embedTitle)
      .setDescription(`${interaction.user}, ${ticketType.intro}`)
      .addFields(
        { name: bt(interaction.guild.id, "Status", "סטטוס"), value: bt(interaction.guild.id, "Waiting for staff", "ממתין לצוות") },
        { name: bt(interaction.guild.id, "Claimed by", "נלקח על ידי"), value: bt(interaction.guild.id, "No one yet", "אף אחד עדיין") },
      )
      .setTimestamp();

    await ticketChannel.send({
      content: `${interaction.user}`,
      embeds: [embed],
      components: [buildTicketActionRow({ guildId: interaction.guild.id })],
    });

    await interaction.editReply(bt(interaction.guild.id, `Your ticket is open: ${ticketChannel}`, `פתחתי לך טיקט: ${ticketChannel}`));
    return;
  }

  if (interaction.isButton() && interaction.customId === TICKET_CLAIM_BUTTON_ID) {
    if (!isStaff(interaction.member)) {
      await interaction.reply({ content: bt(interaction.guild.id, "Only staff can claim a ticket.", "רק צוות יכול לקחת טיקט."), flags: 64 });
      return;
    }

    const ticketOwnerId = getTicketOwnerId(interaction.channel);
    if (!ticketOwnerId) {
      await interaction.reply({ content: bt(interaction.guild.id, "I couldn't identify who opened this ticket.", "לא הצלחתי לזהות מי פתח את הטיקט."), flags: 64 });
      return;
    }

    await interaction.deferUpdate();

    try {
      const { staffRoleIds } = getGuildConfig(interaction.guild.id);
      const validStaffRoleIds = getValidRoleIds(interaction.guild, staffRoleIds);
      await Promise.all([
        ...validStaffRoleIds.map((roleId) => interaction.channel.permissionOverwrites.edit(roleId, {
          ViewChannel: false,
        })),
        interaction.channel.permissionOverwrites.edit(ticketOwnerId, {
          ViewChannel: true,
          SendMessages: true,
          ReadMessageHistory: true,
        }),
        interaction.channel.permissionOverwrites.edit(interaction.user.id, {
          ViewChannel: true,
          SendMessages: true,
          ReadMessageHistory: true,
        }),
      ]);
      await interaction.channel.setTopic(`${interaction.channel.topic}:claimed:${interaction.user.id}`);
    } catch (error) {
      console.error(error);
      await interaction.followUp({
        content: bt(interaction.guild.id, "I couldn't update the ticket permissions. Check that the bot has Manage Channels.", "לא הצלחתי לשנות הרשאות לטיקט. צריך לבדוק שיש לבוט Manage Channels."),
        flags: 64,
      });
      return;
    }

    const oldEmbed = interaction.message.embeds[0];
    const embed = EmbedBuilder.from(oldEmbed ?? new EmbedBuilder())
      .setColor(0x2ecc71)
      .setFields(
        { name: bt(interaction.guild.id, "Status", "סטטוס"), value: bt(interaction.guild.id, "In progress", "בטיפול") },
        { name: bt(interaction.guild.id, "Claimed by", "נלקח על ידי"), value: `${interaction.user}` },
      )
      .setTimestamp();

    await interaction.message.edit({
      embeds: [embed],
      components: [buildTicketActionRow({ claimedBy: interaction.user.username, guildId: interaction.guild.id })],
    });

    await interaction.channel.send(bt(interaction.guild.id,
      `Ticket claimed by ${interaction.user}. From now on, only ${interaction.user} and <@${ticketOwnerId}> can see it.`,
      `הטיקט נלקח על ידי ${interaction.user}. מעכשיו רק ${interaction.user} ו־<@${ticketOwnerId}> יכולים לראות אותו.`));
    return;
  }

  if (interaction.isButton() && interaction.customId === TICKET_CLOSE_BUTTON_ID) {
    const ticketOwnerId = getTicketOwnerId(interaction.channel);
    const canOwnerClose = ticketOwnerId === interaction.user.id && hasEveryoneFinished(interaction.channel);

    if (!isStaff(interaction.member) && !canOwnerClose) {
      await interaction.reply({
        content: bt(interaction.guild.id, "Only staff can close this ticket.", "רק צוות יכול לסגור את הטיקט."),
        flags: 64,
      });
      return;
    }

    await interaction.reply(bt(interaction.guild.id, "This ticket will close in 5 seconds.", "הטיקט ייסגר בעוד 5 שניות."));
    await sendTicketTranscript(interaction.channel, `${interaction.user.tag || interaction.user.username} (${interaction.user.id})`).catch(console.error);
    setTimeout(() => {
      interaction.channel.delete("Ticket closed").catch(console.error);
    }, 5000);
    return;
  }

  if (interaction.isButton() && interaction.customId === HELP_CLAIM_BUTTON_ID) {
    if (!isStaff(interaction.member)) {
      await interaction.reply({ content: bt(interaction.guild.id, "Only staff with the required role can claim this request.", "רק חבר צוות עם הרול המתאים יכול לקחת את הפנייה הזאת."), flags: 64 });
      return;
    }

    const oldEmbed = interaction.message.embeds[0];
    const voiceField = oldEmbed?.fields?.find((field) => ["Voice channel", "שיחת קול"].includes(field.name));
    const requestChannelField = oldEmbed?.fields?.find((field) => ["Request channel", "חדר בקשה"].includes(field.name));

    const embed = EmbedBuilder.from(oldEmbed ?? new EmbedBuilder())
      .setColor(0x2ecc71)
      .setFields(
        { name: bt(interaction.guild.id, "Status", "סטטוס"), value: bt(interaction.guild.id, `Claimed by ${interaction.user}`, `בטיפול של ${interaction.user}`) },
        { name: bt(interaction.guild.id, "Voice channel", "שיחת קול"), value: voiceField?.value ?? bt(interaction.guild.id, "Unknown", "לא ידוע") },
        { name: bt(interaction.guild.id, "Request channel", "חדר בקשה"), value: requestChannelField?.value ?? `${interaction.channel}` },
      )
      .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(HELP_CLAIM_BUTTON_ID)
          .setLabel(bt(interaction.guild.id, `Claimed by ${interaction.user.username}`, `נלקח על ידי ${interaction.user.username}`))
        .setStyle(ButtonStyle.Success)
        .setDisabled(true),
    );

    await interaction.update({ embeds: [embed], components: [row] });
    return;
  }

  if (interaction.isButton() && interaction.customId.startsWith(GIVEAWAY_JOIN_PREFIX)) {
    const giveawayId = interaction.customId.slice(GIVEAWAY_JOIN_PREFIX.length);
    const giveaway = getGiveaway(giveawayId);

    if (!giveaway || giveaway.ended) {
      await interaction.reply({ content: bt(interaction.guild.id, "This giveaway is no longer active.", "ההגרלה הזאת כבר לא פעילה."), flags: 64 });
      return;
    }

    if (!isFeatureEnabled(interaction.guild.id, "giveaways")) {
      await interaction.reply({ content: bt(interaction.guild.id, "Giveaways are disabled on this server.", "מערכת ההגרלות כבויה בשרת הזה."), flags: 64 });
      return;
    }

    const alreadyJoined = giveaway.participants?.includes(interaction.user.id);
    const updatedGiveaway = updateGiveaway(giveawayId, (current) => ({
      ...current,
      participants: alreadyJoined
        ? current.participants
        : [...(current.participants || []), interaction.user.id],
    }));

    if (!alreadyJoined && updatedGiveaway) {
      await interaction.message.edit(buildGiveawayMessage(updatedGiveaway)).catch(console.error);
    }

    await interaction.reply({
      content: alreadyJoined
        ? bt(interaction.guild.id, "You're already in this giveaway.", "אתה כבר משתתף בהגרלה הזאת.")
        : bt(interaction.guild.id, "You joined the giveaway. Good luck!", "נכנסת להגרלה. בהצלחה!"),
      flags: 64,
    });
    return;
  }

  if (!interaction.isButton() || interaction.customId !== VERIFY_BUTTON_ID) return;

  const { features, verifiedRoleId } = getGuildConfig(interaction.guild.id);
  if (!features.verify) {
    await interaction.reply({ content: bt(interaction.guild.id, "Verification is disabled on this server.", "מערכת האימות כבויה בשרת הזה."), flags: 64 });
    return;
  }

  if (!verifiedRoleId) {
    await interaction.reply({ content: bt(interaction.guild.id, "The verification role hasn't been configured yet.", "תפקיד האימות עדיין לא הוגדר."), flags: 64 });
    return;
  }

  const role = await interaction.guild.roles.fetch(verifiedRoleId).catch(() => null);
  if (!role) {
    await interaction.reply({ content: bt(interaction.guild.id, "I couldn't find the configured verification role.", "לא מצאתי את תפקיד האימות שהוגדר."), flags: 64 });
    return;
  }

  await interaction.member.roles.add(role).catch(async (error) => {
    console.error(error);
    await interaction.reply({
      content: bt(interaction.guild.id, "I couldn't add the role. Check my role position and permissions.", "לא הצלחתי להוסיף את התפקיד. בדקו את מיקום התפקיד ואת ההרשאות שלי."),
      flags: 64,
    });
  });

  if (!interaction.replied) {
    await interaction.reply({ content: bt(interaction.guild.id, "You're verified. Welcome!", "האימות הושלם. ברוך הבא!"), flags: 64 });
  }
});

client.login(DISCORD_TOKEN).catch((error) => {
  console.error("Bot Discord client login failed:", error);
});

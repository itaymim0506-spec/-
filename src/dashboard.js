require("dotenv").config();

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const express = require("express");
const multer = require("multer");
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  GatewayIntentBits,
  StringSelectMenuBuilder,
} = require("discord.js");
const { DEFAULT_CONFIG, getGuildConfig, setGuildConfig } = require("./config-store");
const { botText, englishOnlyText, localizedDefault } = require("./bot-locale");
const { getGiveaway, readGiveaways, setGiveaway } = require("./giveaway-store");
const { isPremiumGuild } = require("./premium-store");

const PORT = Number(process.env.PORT || process.env.DASHBOARD_PORT || 3000);
const BASE_URL = (process.env.DASHBOARD_BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const DISCORD_CLIENT_SECRET = String(process.env.DISCORD_CLIENT_SECRET || process.env.CLIENT_SECRET || "").trim();
const DISCORD_REDIRECT_URI = `${BASE_URL}/auth/discord/callback`;
const DISCORD_TOKEN = String(process.env.DISCORD_TOKEN || "")
  .trim()
  .replace(/^Bot\s+/i, "");
const ADMINISTRATOR_PERMISSION = 8n;
const sessions = new Map();
const oauthStates = new Set();
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(DATA_DIR, "uploads");
const VERIFY_BUTTON_ID = "verify_member";
const TICKET_SELECT_MENU_ID = "select_ticket_type";
const GIVEAWAY_JOIN_PREFIX = "giveaway_join_";
const EDIT_BATTLE_JOIN_BUTTON_ID = "join_edit_battle";
const RANDOM_PRIVATE_CHAT_BUTTON_ID = "random_private_chat";
const PRIVATE_CHAT_INVITATIONS_BUTTON_ID = "private_chat_invitations";
const TICKET_PANEL_IMAGE_PATH = path.join(
  process.env.USERPROFILE || "C:\\Users\\איתי",
  "Downloads",
  "ChatGPT Image May 13, 2026, 08_57_08 PM.png",
);
const TICKET_PANEL_IMAGE_NAME = "tickets-banner.png";
const EDIT_BATTLE_IMAGE_PATH = path.join(
  process.env.USERPROFILE || "C:\\Users\\איתי",
  "Downloads",
  "ChatGPT Image May 13, 2026, 09_18_40 PM.png",
);
const EDIT_BATTLE_IMAGE_NAME = "edit-battle.png";

const app = express();
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const FREE_TICKET_TYPE_LIMIT = 3;
const FREE_BLOCKED_WORD_LIMIT = 15;

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
      const extension = path.extname(file.originalname || "").toLowerCase() || ".png";
      cb(null, `${Date.now()}-${crypto.randomBytes(6).toString("hex")}${extension}`);
    },
  }),
  fileFilter: (req, file, cb) => {
    cb(null, file.mimetype?.startsWith("image/"));
  },
  limits: { fileSize: 8 * 1024 * 1024 },
});

const imageUpload = upload.fields([
  { name: "ticketPanelImageFile", maxCount: 1 },
  { name: "verifyImageFile", maxCount: 1 },
  { name: "welcomeImageFile", maxCount: 1 },
  { name: "giveawayImageFile", maxCount: 1 },
  { name: "privateChatPanelImageFile", maxCount: 1 },
]);

app.use(express.urlencoded({ extended: true }));
app.use("/assets", express.static("public"));
app.use("/uploads", express.static(UPLOAD_DIR));

function parseIds(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }

  return String(value || "")
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value === undefined) return [];
  return [value];
}

function slugForConfig(value, fallback = "ticket") {
  const cleaned = String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return cleaned || fallback;
}

function parseColor(value, fallback = 0x2ecc71) {
  const hex = String(value || "").trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(hex)) return Number.parseInt(hex, 16);
  return fallback;
}

function getTicketTypes(config, guildId) {
  const ticketTypes = Array.isArray(config.ticketTypes) && config.ticketTypes.length
    ? config.ticketTypes
    : DEFAULT_CONFIG.ticketTypes;

  return ticketTypes.map((ticketType, index) => {
    const id = slugForConfig(ticketType.id || ticketType.buttonLabel || `ticket-${index + 1}`, `ticket-${index + 1}`);
    return {
      id,
      buttonId: `open_ticket_${id}`,
      buttonLabel: localizedDefault(guildId, ticketType.buttonLabel, "Open ticket", `טיקט ${index + 1}`),
      channelPrefix: slugForConfig(ticketType.channelPrefix || ticketType.buttonLabel || id, "ticket"),
      buttonStyle: ticketType.buttonStyle || "primary",
    };
  });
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

function formatPreviewTemplate(template, guild) {
  return String(template || "")
    .replaceAll("{user}", "@משתמש")
    .replaceAll("{username}", "משתמש")
    .replaceAll("{server}", guild.name);
}

function buildTicketPanelMessages(guildId) {
  const config = getGuildConfig(guildId);
  const ticketTypes = getTicketTypes(config, guildId);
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
          .setPlaceholder(botText(guildId, "Choose a ticket topic", "בחרו נושא לטיקט"))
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

function buildVerifyPanel(guildId) {
  const config = getGuildConfig(guildId);
  const components = [
    { type: 10, content: localizedDefault(guildId, config.verifyText, "Click the button to get verified", "לחצו על הכפתור כדי לקבל גישה לשרת") },
  ];

  if (config.verifyImageUrl) {
    components.push({ type: 12, items: [{ media: { url: config.verifyImageUrl } }] });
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

function buildWelcomeMessage(guild) {
  const config = getGuildConfig(guild.id);
  const embed = new EmbedBuilder()
    .setColor(parseColor(config.welcomeColor))
    .setTitle(localizedDefault(guild.id, config.welcomeTitle, "Welcome!", "ברוכים הבאים!"))
    .setDescription(formatPreviewTemplate(
      localizedDefault(guild.id, config.welcomeMessage, "Hey {user}, welcome to **{server}**.", "היי {user}, ברוך הבא ל־**{server}**."),
      guild,
    ))
    .setTimestamp();

  if (client.user) {
    embed.setThumbnail(client.user.displayAvatarURL({ size: 128 }));
  }

  if (config.welcomeImageUrl) {
    embed.setImage(config.welcomeImageUrl);
  }

  return { embeds: [embed] };
}

function buildGiveawayMessage(giveaway) {
  const guildId = giveaway.guildId;
  const ended = Boolean(giveaway.ended);
  const winnersText = giveaway.winnerIds?.length
    ? giveaway.winnerIds.map((userId) => `<@${userId}>`).join(", ")
    : botText(guildId, "None yet", "עדיין אין");

  const embed = new EmbedBuilder()
    .setColor(ended ? 0x2ecc71 : 0xf1c40f)
    .setTitle(`🎉 ${giveaway.prize}`)
    .setDescription(localizedDefault(guildId, giveaway.description, "Click the button to join the giveaway.", "לחצו על הכפתור כדי להשתתף בהגרלה."))
    .addFields(
      { name: botText(guildId, "Winners", "זוכים"), value: String(giveaway.winnerCount || 1), inline: true },
      { name: botText(guildId, "Participants", "משתתפים"), value: String(giveaway.participants?.length || 0), inline: true },
      { name: ended ? botText(guildId, "Selected winners", "הזוכים שנבחרו") : botText(guildId, "Ends", "מסתיימת"), value: ended ? winnersText : `<t:${Math.floor(giveaway.endAt / 1000)}:R>`, inline: false },
    )
    .setTimestamp();

  if (giveaway.imageUrl) embed.setImage(giveaway.imageUrl);

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`${GIVEAWAY_JOIN_PREFIX}${giveaway.id}`)
          .setLabel(ended ? botText(guildId, "Giveaway ended", "ההגרלה הסתיימה") : botText(guildId, "Join giveaway", "השתתף בהגרלה"))
          .setStyle(ended ? ButtonStyle.Secondary : ButtonStyle.Success)
          .setDisabled(ended),
      ),
    ],
  };
}

function pickGiveawayWinners(participants, winnerCount, previousWinnerIds = []) {
  const uniqueParticipants = [...new Set(participants || [])];
  const previousWinnerSet = new Set(previousWinnerIds || []);
  let pool = uniqueParticipants.filter((userId) => !previousWinnerSet.has(userId));
  if (pool.length < Number(winnerCount || 1)) pool = uniqueParticipants;

  const winners = [];
  while (pool.length && winners.length < Number(winnerCount || 1)) {
    const index = Math.floor(Math.random() * pool.length);
    winners.push(pool.splice(index, 1)[0]);
  }
  return winners;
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

function trimField(value) {
  return String(value || "").trim();
}

function uploadedImageUrl(files, fieldName, fallbackValue) {
  const uploadedFile = files?.[fieldName]?.[0];
  if (!uploadedFile) return trimField(fallbackValue);
  return `${BASE_URL}/uploads/${uploadedFile.filename}`;
}

function keepExistingWhenBlank(value, existingValue) {
  const nextValue = trimField(value);
  return nextValue || existingValue || "";
}

function premiumNotice(featureName) {
  return `<p class="muted premium-note">Premium required for ${escapeHtml(featureName)}.</p>`;
}

function premiumBadge() {
  return `<span class="premium-badge" title="Premium feature">Premium</span>`;
}

function applyPlanLimits(guildId, config) {
  if (isPremiumGuild(guildId)) return config;

  return {
    ...config,
    features: {
      ...config.features,
      editBattles: false,
      giveaways: false,
    },
    ticketTranscriptChannelId: "",
    ticketTypes: (config.ticketTypes || DEFAULT_CONFIG.ticketTypes).slice(0, FREE_TICKET_TYPE_LIMIT),
    welcomeImageUrl: "",
    privateChatPanelTitle: DEFAULT_CONFIG.privateChatPanelTitle,
    privateChatPanelDescription: DEFAULT_CONFIG.privateChatPanelDescription,
    privateChatResultsChannelId: "",
    privateChatPanelColor: DEFAULT_CONFIG.privateChatPanelColor,
    privateChatButtonLabel: DEFAULT_CONFIG.privateChatButtonLabel,
    privateChatButtonStyle: DEFAULT_CONFIG.privateChatButtonStyle,
    privateChatRandomButtonLabel: DEFAULT_CONFIG.privateChatRandomButtonLabel,
    privateChatRandomButtonStyle: DEFAULT_CONFIG.privateChatRandomButtonStyle,
    privateChatInvitationsButtonLabel: DEFAULT_CONFIG.privateChatInvitationsButtonLabel,
    privateChatPanelImageUrl: "",
    blockedWords: (config.blockedWords || []).slice(0, FREE_BLOCKED_WORD_LIMIT),
  };
}

const ENGLISH_TEXT = new Map(Object.entries({
  "פתיחת טיקטים": "Open tickets",
  "לחצו על הכפתור כדי לפתוח טיקט לצוות.": "Click the button to open a ticket for the staff.",
  "פתח טיקט": "Open ticket",
  "טיקט חדש": "New ticket",
  "תכתוב כאן במה אתה צריך עזרה. צוות יענה לך בהקדם.": "Write what you need help with. Staff will respond as soon as possible.",
  "תכתוב כאן מה יופיע למשתמש בתוך הטיקט.": "Write what the user will see inside the ticket.",
  "כדי להיות מאומתים לחצו על הכפתור": "Click the button to get verified",
  "לחצו על הכפתור כדי להשתתף בהגרלה.": "Click the button to join the giveaway.",
  "פרס חדש": "New prize",
  "ההודעה נמחקה כי היא כוללת מילה אסורה.": "The message was deleted because it contains a blocked word.",
  "נא לא להספים.": "Please do not spam.",
  "כחול": "Blue",
  "אפור": "Gray",
  "ירוק": "Green",
  "אדום": "Red",
  "כפתורים": "Buttons",
  "רשימה נפתחת": "Dropdown",
  "לפי מספר הטיקט": "By ticket number",
  "לפי שם המשתמש": "By username",
  "לפי הנושא שעליו פתחו": "By selected topic",
  "בחר חדר לשליחה מהאתר": "Choose a channel to send from the website",
  "בחר חדר לשליחת הגרלה": "Choose a channel for the giveaway",
  "בחר הגרלה": "Choose giveaway",
  "אין הגרלות שהסתיימו": "No ended giveaways",
  "החדר שבו מפעילים": "The channel where the panel appears",
  "החדר שבו מריצים /setup-ticket": "The channel where the ticket panel appears",
  "צור אוטומטית / בלי קטגוריה": "Create automatically / no category",
  "לא לשלוח Transcript": "Do not send transcript",
  "כולם יכולים לפתוח": "Everyone can open",
  "לא מוגדר": "Not configured",
  "לא לשלוח לוגים": "Do not send logs",
}));

function englishText(value) {
  const rawValue = String(value ?? "");
  const trimmedValue = rawValue.trim();
  return ENGLISH_TEXT.get(trimmedValue) || rawValue;
}

function englishBotText(value, fallback = "") {
  return englishOnlyText(englishText(value), fallback);
}

function buildGuildConfigFromBody(body, files = {}, guildId = "") {
  const premium = isPremiumGuild(guildId);
  const existingConfig = getGuildConfig(guildId);
  const config = {
    features: {
      verify: Boolean(body.featureVerify),
      welcome: Boolean(body.featureWelcome),
      help: Boolean(body.featureHelp),
      tickets: Boolean(body.featureTickets),
      editBattles: premium && Boolean(body.featureEditBattles),
      giveaways: premium && Boolean(body.featureGiveaways),
      moderation: Boolean(body.featureModeration),
      music: Boolean(body.featureMusic),
    },
    botLanguage: "en",
    ticketCategoryId: keepExistingWhenBlank(body.ticketCategoryId, existingConfig.ticketCategoryId),
    ticketOpenRoleId: keepExistingWhenBlank(body.ticketOpenRoleId, existingConfig.ticketOpenRoleId),
    ticketPanelChannelId: keepExistingWhenBlank(body.ticketPanelChannelId, existingConfig.ticketPanelChannelId),
    ticketPanelTitle: englishBotText(trimField(body.ticketPanelTitle), DEFAULT_CONFIG.ticketPanelTitle),
    ticketPanelDescription: englishBotText(trimField(body.ticketPanelDescription), DEFAULT_CONFIG.ticketPanelDescription),
    ticketPanelImageUrl: uploadedImageUrl(files, "ticketPanelImageFile", body.ticketPanelImageUrl),
    ticketPanelDisplayMode: ["buttons", "select"].includes(body.ticketPanelDisplayMode)
      ? body.ticketPanelDisplayMode
      : "buttons",
    ticketNameMode: body.ticketNameMode || "number",
    ticketTranscriptChannelId: premium ? keepExistingWhenBlank(body.ticketTranscriptChannelId, existingConfig.ticketTranscriptChannelId) : "",
    ticketTypes: parseTicketTypes(body),
    staffRoleIds: parseIds(body.staffRoleIds),
    verifiedRoleId: keepExistingWhenBlank(body.verifiedRoleId, existingConfig.verifiedRoleId),
    verifyPanelChannelId: keepExistingWhenBlank(body.verifyPanelChannelId, existingConfig.verifyPanelChannelId),
    verifyText: englishBotText(trimField(body.verifyText), DEFAULT_CONFIG.verifyText),
    verifyButtonLabel: englishBotText(trimField(body.verifyButtonLabel), DEFAULT_CONFIG.verifyButtonLabel),
    verifyAccentColor: trimField(body.verifyAccentColor),
    verifyImageUrl: uploadedImageUrl(files, "verifyImageFile", body.verifyImageUrl),
    welcomeChannelId: keepExistingWhenBlank(body.welcomeChannelId, existingConfig.welcomeChannelId),
    welcomeTitle: englishBotText(trimField(body.welcomeTitle), DEFAULT_CONFIG.welcomeTitle),
    welcomeMessage: englishBotText(trimField(body.welcomeMessage), DEFAULT_CONFIG.welcomeMessage),
    welcomeColor: trimField(body.welcomeColor),
    welcomeImageUrl: premium ? uploadedImageUrl(files, "welcomeImageFile", body.welcomeImageUrl) : "",
    editBattlePanelChannelId: keepExistingWhenBlank(body.editBattlePanelChannelId, existingConfig.editBattlePanelChannelId),
    privateChatPanelTitle: premium ? englishBotText(trimField(body.privateChatPanelTitle), DEFAULT_CONFIG.privateChatPanelTitle).slice(0, 256) : DEFAULT_CONFIG.privateChatPanelTitle,
    privateChatPanelDescription: premium ? englishBotText(trimField(body.privateChatPanelDescription), DEFAULT_CONFIG.privateChatPanelDescription).slice(0, 4096) : DEFAULT_CONFIG.privateChatPanelDescription,
    privateChatCloseCommand: (() => {
      const command = trimField(body.privateChatCloseCommand || existingConfig.privateChatCloseCommand || DEFAULT_CONFIG.privateChatCloseCommand)
        .replace(/^!+/, "")
        .toLowerCase();
      return premium && /^[a-z0-9_-]{1,32}$/i.test(command)
        ? command
        : DEFAULT_CONFIG.privateChatCloseCommand;
    })(),
    privateChatResultsChannelId: premium ? trimField(body.privateChatResultsChannelId) : "",
    privateChatPanelColor: premium ? trimField(body.privateChatPanelColor) : DEFAULT_CONFIG.privateChatPanelColor,
    privateChatButtonLabel: premium ? englishBotText(trimField(body.privateChatButtonLabel), DEFAULT_CONFIG.privateChatButtonLabel).slice(0, 80) : DEFAULT_CONFIG.privateChatButtonLabel,
    privateChatButtonStyle: premium && ["primary", "secondary", "success", "danger"].includes(body.privateChatButtonStyle)
      ? body.privateChatButtonStyle
      : DEFAULT_CONFIG.privateChatButtonStyle,
    privateChatRandomButtonLabel: premium ? englishBotText(trimField(body.privateChatRandomButtonLabel), DEFAULT_CONFIG.privateChatRandomButtonLabel).slice(0, 80) : DEFAULT_CONFIG.privateChatRandomButtonLabel,
    privateChatRandomButtonStyle: premium && ["primary", "secondary", "success", "danger"].includes(body.privateChatRandomButtonStyle)
      ? body.privateChatRandomButtonStyle
      : DEFAULT_CONFIG.privateChatRandomButtonStyle,
    privateChatInvitationsButtonLabel: premium ? englishBotText(trimField(body.privateChatInvitationsButtonLabel), DEFAULT_CONFIG.privateChatInvitationsButtonLabel).slice(0, 80) : DEFAULT_CONFIG.privateChatInvitationsButtonLabel,
    privateChatPanelImageUrl: premium ? uploadedImageUrl(files, "privateChatPanelImageFile", body.privateChatPanelImageUrl) : "",
    giveawayChannelId: keepExistingWhenBlank(body.giveawayChannelId, existingConfig.giveawayChannelId),
    giveawayPrize: englishBotText(trimField(body.giveawayPrize), DEFAULT_CONFIG.giveawayPrize),
    giveawayDescription: englishBotText(trimField(body.giveawayDescription), DEFAULT_CONFIG.giveawayDescription),
    giveawayWinnerCount: Math.max(1, Number(body.giveawayWinnerCount || 1)),
    giveawayDurationMinutes: Math.max(1, Number(body.giveawayDurationMinutes || 60)),
    giveawayImageUrl: uploadedImageUrl(files, "giveawayImageFile", body.giveawayImageUrl),
    moderationLogChannelId: keepExistingWhenBlank(body.moderationLogChannelId, existingConfig.moderationLogChannelId),
    blockedWords: trimField(body.blockedWords).split(/[\n,]+/).map((word) => word.trim()).filter(Boolean).slice(0, premium ? undefined : FREE_BLOCKED_WORD_LIMIT),
    blockedWordsMessage: englishBotText(trimField(body.blockedWordsMessage), DEFAULT_CONFIG.blockedWordsMessage),
    antiSpamMaxMessages: Math.max(2, Number(body.antiSpamMaxMessages || 5)),
    antiSpamWindowSeconds: Math.max(2, Number(body.antiSpamWindowSeconds || 6)),
    antiSpamMessage: englishBotText(trimField(body.antiSpamMessage), DEFAULT_CONFIG.antiSpamMessage),
  };

  return applyPlanLimits(guildId, config);
}

function parseTicketTypes(body) {
  const ids = asArray(body.ticketTypeId);
  const labels = asArray(body.ticketTypeButtonLabel);
  const prefixes = asArray(body.ticketTypeChannelPrefix);
  const titles = asArray(body.ticketTypeEmbedTitle);
  const intros = asArray(body.ticketTypeIntro);
  const buttonStyles = asArray(body.ticketTypeButtonStyle);

  const ticketTypes = labels.map((label, index) => ({
    id: slugForConfig(ids[index] || label || `ticket-${index + 1}`, `ticket-${index + 1}`),
    buttonLabel: englishBotText(String(label || "").trim()),
    channelPrefix: slugForConfig(prefixes[index] || label || `ticket-${index + 1}`, "ticket"),
    embedTitle: englishBotText(String(titles[index] || label || "New ticket").trim(), "New ticket"),
    intro: englishBotText(String(intros[index] || "Write what you need help with. Staff will respond as soon as possible.").trim(), "Write what you need help with. Staff will respond as soon as possible."),
    buttonStyle: ["primary", "secondary", "success", "danger"].includes(buttonStyles[index])
      ? buttonStyles[index]
      : "primary",
  })).filter((ticketType) => ticketType.buttonLabel);

  return ticketTypes.length ? ticketTypes : DEFAULT_CONFIG.ticketTypes;
}

function checkbox(name, label, checked, value = "1", options = {}) {
  const disabled = options.disabled ? "disabled" : "";
  const disabledClass = options.disabled ? " check-disabled" : "";
  return `<label class="check${disabledClass}"><input type="checkbox" name="${name}" value="${escapeHtml(value)}" ${checked ? "checked" : ""} ${disabled}> ${escapeHtml(englishText(label))}</label>`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function option(value, label, selected = false) {
  return `<option value="${escapeHtml(value)}" ${selected ? "selected" : ""}>${escapeHtml(englishText(label))}</option>`;
}

function select(name, items, selectedValue, emptyLabel = "Not configured") {
  return `<select name="${name}">
    ${option("", emptyLabel, !selectedValue)}
    ${items.map((item) => option(item.id, item.label, item.id === selectedValue)).join("")}
  </select>`;
}

function textInput(name, value, placeholder = "") {
  return `<input name="${name}" value="${escapeHtml(englishText(value || ""))}" placeholder="${escapeHtml(englishText(placeholder))}">`;
}

function fileInput(name) {
  return `
    <label class="file-upload">
      <input type="file" name="${name}" accept="image/*">
      <span class="file-button">Choose image file</span>
      <span class="file-name" data-empty-label="No file selected">No file selected</span>
    </label>
  `;
}

function colorInput(name, value) {
  const color = /^#[0-9a-fA-F]{6}$/.test(String(value || "")) ? value : "#2ecc71";
  return `<input type="color" name="${name}" value="${escapeHtml(color)}" data-welcome-color>`;
}

function textArea(name, value, placeholder = "") {
  return `<textarea name="${name}" placeholder="${escapeHtml(englishText(placeholder))}">${escapeHtml(englishText(value || ""))}</textarea>`;
}

function multiSelect(name, items, selectedValues) {
  const selectedSet = new Set(selectedValues || []);
  return `<div class="choice-list">
    ${items.map((item) => checkbox(name, item.label, selectedSet.has(item.id), item.id)).join("") || "<p class=\"muted\">No roles to choose from.</p>"}
  </div>`;
}

function renderTicketTypeRows(ticketTypes) {
  return (ticketTypes || DEFAULT_CONFIG.ticketTypes).map((ticketType, index) => `
    <div class="ticket-type-row">
      <h4>סוג טיקט ${index + 1}</h4>
      <input type="hidden" name="ticketTypeId" value="${escapeHtml(ticketType.id || `ticket-${index + 1}`)}">
      <label>שם הכפתור</label>
      ${textInput("ticketTypeButtonLabel", ticketType.buttonLabel, "פתח טיקט")}
      <label>צבע הכפתור</label>
      ${select("ticketTypeButtonStyle", [
        { id: "primary", label: "כחול" },
        { id: "secondary", label: "אפור" },
        { id: "success", label: "ירוק" },
        { id: "danger", label: "אדום" },
      ], ticketType.buttonStyle || "primary", "כחול")}
      <label>תחילת שם החדר</label>
      ${textInput("ticketTypeChannelPrefix", ticketType.channelPrefix, "ticket")}
      <label>כותרת בתוך הטיקט</label>
      ${textInput("ticketTypeEmbedTitle", ticketType.embedTitle, "New ticket")}
      <label>הודעה בתוך הטיקט</label>
      ${textArea("ticketTypeIntro", ticketType.intro, "Write what the user will see inside the ticket.")}
      <button type="button" class="button secondary" data-remove-ticket-type>מחק סוג טיקט</button>
    </div>
  `).join("");
}

function parseCookies(req) {
  return Object.fromEntries(
    String(req.headers.cookie || "")
      .split(";")
      .map((cookie) => cookie.trim())
      .filter(Boolean)
      .map((cookie) => {
        const [name, ...valueParts] = cookie.split("=");
        return [name, decodeURIComponent(valueParts.join("="))];
      }),
  );
}

function setCookie(res, name, value, options = "") {
  res.append("Set-Cookie", `${name}=${encodeURIComponent(value)}; HttpOnly; SameSite=Lax; Path=/${options}`);
}

function clearCookie(res, name) {
  res.append("Set-Cookie", `${name}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

function getSession(req) {
  const sessionId = parseCookies(req).dashboard_session;
  return sessionId ? sessions.get(sessionId) : null;
}

function hasGuildAdmin(req, guildId) {
  return getSession(req)?.adminGuildIds?.includes(guildId) ?? false;
}

function requireAuth(req, res, next) {
  if (getSession(req)) return next();
  res.redirect("/login");
}

function requireGuildAdmin(req, res, next) {
  if (hasGuildAdmin(req, req.params.guildId)) return next();
  res.status(403).send(layout("No Access", `<div class="card">You need Administrator in this server to control its bot settings. <a href="/">Back</a></div>`));
}

async function getWritableTextChannel(guild, channelId) {
  if (!channelId) return null;
  const channel = await guild.channels.fetch(channelId).catch(() => null);
  return channel?.isTextBased() ? channel : null;
}

async function discordFetch(path, accessToken) {
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!response.ok) {
    throw new Error(`Discord API ${path} failed with ${response.status}`);
  }

  return response.json();
}

async function exchangeDiscordCode(code) {
  const response = await fetch("https://discord.com/api/v10/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.CLIENT_ID,
      client_secret: DISCORD_CLIENT_SECRET,
      grant_type: "authorization_code",
      code,
      redirect_uri: DISCORD_REDIRECT_URI,
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text().catch(() => "");
    throw new Error(`Discord token exchange failed with ${response.status}: ${errorBody}`);
  }

  return response.json();
}

function getAdminGuildIds(discordGuilds) {
  return discordGuilds
    .filter((guild) => (BigInt(guild.permissions || 0) & ADMINISTRATOR_PERMISSION) === ADMINISTRATOR_PERMISSION)
    .map((guild) => guild.id);
}

function getDiscordLoginUrl(state) {
  const authorizeUrl = new URL("https://discord.com/oauth2/authorize");
  authorizeUrl.searchParams.set("client_id", process.env.CLIENT_ID);
  authorizeUrl.searchParams.set("redirect_uri", DISCORD_REDIRECT_URI);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("scope", "identify guilds");
  authorizeUrl.searchParams.set("state", state);
  authorizeUrl.searchParams.set("prompt", "consent");
  return authorizeUrl.toString();
}

function getBotInviteUrl() {
  const inviteUrl = new URL("https://discord.com/oauth2/authorize");
  inviteUrl.searchParams.set("client_id", process.env.CLIENT_ID || "");
  inviteUrl.searchParams.set("permissions", "8");
  inviteUrl.searchParams.set("scope", "bot applications.commands");
  return inviteUrl.toString();
}

function getUserAvatarUrl(user) {
  if (!user) return "https://cdn.discordapp.com/embed/avatars/0.png";
  if (user.avatar) {
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64`;
  }
  const discriminator = Number(user.discriminator || 0);
  return `https://cdn.discordapp.com/embed/avatars/${discriminator % 5}.png`;
}

function sendResultPage(title, message, guildId, section) {
  return layout(title, `
    <div class="card">
      <h2>${escapeHtml(title)}</h2>
      <p>${escapeHtml(message)}</p>
      <a class="button" href="/guild/${escapeHtml(guildId)}#${escapeHtml(section)}">חזרה</a>
    </div>
  `);
}

function getCategoryOptions(guild) {
  return [...guild.channels.cache.values()]
    .filter((channel) => channel.type === ChannelType.GuildCategory)
    .sort((a, b) => a.rawPosition - b.rawPosition)
    .map((channel) => ({ id: channel.id, label: channel.name }));
}

function getTextChannelOptions(guild) {
  return [...guild.channels.cache.values()]
    .filter((channel) => channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement)
    .sort((a, b) => a.rawPosition - b.rawPosition)
    .map((channel) => ({ id: channel.id, label: `#${channel.name}` }));
}

function getRoleOptions(guild) {
  return [...guild.roles.cache.values()]
    .filter((role) => role.id !== guild.id && !role.managed)
    .sort((a, b) => b.position - a.position)
    .map((role) => ({ id: role.id, label: role.name }));
}

function layout(title, body, session = null) {
  const user = session?.user;
  return `<!doctype html>
<html lang="en" dir="ltr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="Bread Bot - Discord bot dashboard for tickets, verification, welcome messages, giveaways, moderation, music, and staff tools.">
  <meta name="keywords" content="Bread Bot, Bread, discord bot, discord dashboard, tickets discord, verification discord, moderation bot">
  <meta name="google-site-verification" content="t_E1zoSmpZ9zBm0DRAKltCWtZypOImgrNE-quWhemQA">
  <meta property="og:title" content="Bread Bot">
  <meta property="og:description" content="Dashboard for managing the Bread Bot Discord bot.">
  <meta property="og:type" content="website">
  <title>${title} | Bread Bot</title>
  <style>
    body { margin: 0; font-family: Arial, sans-serif; background: #111318; color: #f4f6fb; }
    header { padding: 16px 24px; background: #181b22; border-bottom: 1px solid #2a2f3a; }
    .topbar { max-width: 1180px; margin: 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 16px; }
    .brand { display: flex; align-items: center; gap: 12px; }
    .brand-mark { width: 42px; height: 42px; border-radius: 8px; object-fit: cover; border: 1px solid #7c3aed; background: #0f1117; }
    .brand-name { display: block; font-size: 20px; font-weight: 800; color: #fff; }
    .brand-sub { display: block; color: #94a3b8; font-size: 12px; margin-top: 2px; }
    .header-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .header-actions .button { margin-top: 0; }
    .profile-menu { position: relative; }
    .profile-menu summary { list-style: none; display: flex; align-items: center; gap: 8px; padding: 8px 10px; border: 1px solid #374151; border-radius: 8px; background: #0f1117; cursor: pointer; }
    .profile-menu summary::-webkit-details-marker { display: none; }
    .profile-avatar { width: 30px; height: 30px; border-radius: 50%; background: #181b22; }
    .profile-name { max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .profile-dropdown { position: absolute; top: calc(100% + 8px); left: 0; min-width: 210px; padding: 12px; border: 1px solid #2a2f3a; border-radius: 8px; background: #181b22; box-shadow: 0 18px 45px rgba(0,0,0,.35); z-index: 10; }
    .profile-dropdown form { margin: 0; }
    .profile-dropdown button, .profile-dropdown .button { width: 100%; text-align: center; margin-top: 10px; box-sizing: border-box; }
    .legal-links { max-width: 980px; margin: 0 auto; padding: 0 24px 24px; color: #94a3b8; }
    .legal-links a { margin-left: 14px; }
    main { max-width: 980px; margin: 0 auto; padding: 24px; }
    a { color: #a78bfa; text-decoration: none; }
    label { display: block; margin: 16px 0 6px; color: #cbd5e1; }
    input, textarea, select { width: 100%; box-sizing: border-box; padding: 11px; border-radius: 6px; border: 1px solid #374151; background: #0f1117; color: #f4f6fb; }
    input[type="checkbox"] { width: auto; margin-left: 8px; }
    html[dir="ltr"] input[type="checkbox"] { margin-left: 0; margin-right: 8px; }
    .file-upload { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 11px; border-radius: 6px; border: 1px solid #374151; background: #0f1117; color: #f4f6fb; }
    .file-upload input[type="file"] { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
    .file-button { display: inline-flex; align-items: center; min-height: 34px; padding: 0 12px; border-radius: 6px; background: #374151; color: #fff; cursor: pointer; }
    .file-name { color: #94a3b8; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    input[type="color"] { height: 48px; padding: 4px; cursor: pointer; }
    textarea { min-height: 120px; direction: ltr; }
    button, .button { display: inline-block; margin-top: 18px; padding: 11px 16px; border: 0; border-radius: 6px; background: #7c3aed; color: white; cursor: pointer; }
    .button.secondary { background: #374151; }
    .card { background: #181b22; border: 1px solid #2a2f3a; border-radius: 8px; padding: 18px; margin-bottom: 18px; }
    .muted { color: #94a3b8; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
    .check { display: flex; align-items: center; margin: 10px 0; color: #f4f6fb; }
    .check-disabled { opacity: .55; cursor: not-allowed; }
    .check-disabled input { cursor: not-allowed; }
    .choice-list { max-height: 260px; overflow: auto; padding: 8px 12px; border: 1px solid #374151; border-radius: 6px; background: #0f1117; }
    .guild-shell { display: grid; grid-template-columns: 230px minmax(0, 1fr); gap: 18px; align-items: start; }
    .side-nav { position: sticky; top: 18px; }
    .side-title { margin: 0 0 12px; color: #f4f6fb; font-size: 18px; }
    .nav-link { display: block; padding: 10px 12px; margin: 6px 0; border-radius: 6px; color: #cbd5e1; background: #111318; border: 1px solid transparent; }
    .nav-link.active { color: #fff; background: #7c3aed; border-color: #9f67ff; }
    .panel-section { display: none; }
    .panel-section.active { display: block; }
    .home-hero { padding: 28px; border-radius: 8px; border: 1px solid #7c3aed; background: linear-gradient(135deg, #181b22 0%, #251a3f 55%, #181b22 100%); }
    .home-title { margin: 0; font-size: 42px; line-height: 1.1; }
    .home-subtitle { max-width: 680px; color: #cbd5e1; font-size: 16px; }
    .login-hero { border-color: #7c3aed; background: linear-gradient(135deg, #181b22 0%, #251a3f 60%, #181b22 100%); }
    .login-title { margin: 0; font-size: 40px; }
    .stat-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-top: 18px; }
    .stat { padding: 14px; background: #111318; border: 1px solid #2a2f3a; border-radius: 8px; }
    .stat strong { display: block; font-size: 20px; margin-bottom: 4px; }
    .price { font-size: 44px; font-weight: 800; margin: 12px 0; color: #fff; }
    .feature-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; padding: 0; list-style: none; }
    .feature-list li { padding: 12px; border: 1px solid #374151; border-radius: 8px; background: #0f1117; }
    .premium-badge { display: inline-flex; align-items: center; margin-left: 8px; padding: 2px 7px; border: 1px solid #f59e0b; border-radius: 999px; background: rgba(245,158,11,.12); color: #fde68a; font-size: 11px; font-weight: 800; line-height: 1.4; text-transform: uppercase; vertical-align: middle; }
    .save-row { position: sticky; bottom: 0; margin-top: 18px; padding: 12px 0; background: #111318; border-top: 1px solid #2a2f3a; }
    .ticket-type-row { padding: 14px; margin: 12px 0; border: 1px solid #374151; border-radius: 8px; background: #111318; }
    .ticket-type-row h4 { margin: 0 0 10px; }
    .welcome-preview { display: grid; grid-template-columns: 1fr 82px; gap: 14px; align-items: start; margin-top: 16px; padding: 14px; border-radius: 8px; background: #0f1117; border-right: 5px solid #2ecc71; }
    .welcome-preview h3 { margin: 0 0 8px; font-size: 18px; }
    .welcome-preview p { margin: 0; color: #cbd5e1; line-height: 1.5; white-space: pre-wrap; }
    .welcome-avatar { width: 72px; height: 72px; border-radius: 50%; border: 2px solid #374151; background: #181b22; }
    .welcome-preview-image { grid-column: 1 / -1; width: 100%; max-height: 280px; object-fit: cover; border-radius: 8px; border: 1px solid #2a2f3a; display: none; }
    .verify-preview { margin-top: 16px; padding: 14px; border-radius: 8px; background: #0f1117; border-right: 5px solid #f17100; }
    .verify-preview p { margin: 0 0 12px; color: #f4f6fb; line-height: 1.5; white-space: pre-wrap; }
    .verify-preview img { width: 100%; max-height: 280px; object-fit: cover; border-radius: 8px; border: 1px solid #2a2f3a; display: none; margin-bottom: 12px; }
    .verify-preview-button { display: inline-block; padding: 9px 14px; border-radius: 6px; background: #2ecc71; color: #fff; font-weight: 700; }
    html[dir="ltr"] .profile-dropdown { left: auto; right: 0; }
    html[dir="ltr"] .legal-links a { margin-left: 0; margin-right: 14px; }
    @media (max-width: 780px) {
      .guild-shell { grid-template-columns: 1fr; }
      .side-nav { position: static; }
      .home-title { font-size: 32px; }
    }
  </style>
</head>
<body>
  <header>
    <div class="topbar">
      <div class="brand">
        <img class="brand-mark" src="/assets/bot-logo.jpg" alt="Bread Bot">
        <span>
          <span class="brand-name">Bread Bot</span>
          <span class="brand-sub">Discord management dashboard</span>
        </span>
      </div>
      <div class="header-actions">
        <a class="button secondary" href="/premium">Premium</a>
        <a class="button" href="/invite">Add to your server</a>
        ${user ? `
          <details class="profile-menu">
            <summary>
              <img class="profile-avatar" src="${escapeHtml(getUserAvatarUrl(user))}" alt="">
              <span class="profile-name">${escapeHtml(user.global_name || user.username || "Discord user")}</span>
            </summary>
            <div class="profile-dropdown">
              <strong>${escapeHtml(user.global_name || user.username || "Discord user")}</strong>
              <p class="muted">${escapeHtml(user.username || "")}</p>
              <form method="post" action="/switch-account">
                <button type="submit" class="button secondary">Switch account</button>
              </form>
              <form method="post" action="/logout">
                <button type="submit" class="button secondary">Log out</button>
              </form>
            </div>
          </details>
        ` : ""}
      </div>
    </div>
  </header>
  <main>${body}</main>
  <footer class="legal-links">
    <a href="/terms">Terms of Service</a>
    <a href="/privacy">Privacy Policy</a>
  </footer>
  <script>
    document.addEventListener("DOMContentLoaded", () => {
      const sections = [...document.querySelectorAll(".panel-section")];
      const links = [...document.querySelectorAll(".nav-link")];
      if (!sections.length) return;

      function showSection(id) {
        const targetId = id || "home";
        sections.forEach((section) => section.classList.toggle("active", section.id === targetId));
        links.forEach((link) => link.classList.toggle("active", link.getAttribute("href") === "#" + targetId));
      }

      links.forEach((link) => {
        link.addEventListener("click", () => showSection(link.getAttribute("href").slice(1)));
      });

      const ticketTypes = document.querySelector("[data-ticket-types]");
      const addTicketType = document.querySelector("[data-add-ticket-type]");
      const template = document.querySelector("#ticket-type-template");

      function wireTicketRemovers() {
        document.querySelectorAll("[data-remove-ticket-type]").forEach((button) => {
          button.onclick = () => {
            if (document.querySelectorAll(".ticket-type-row").length > 1) {
              button.closest(".ticket-type-row").remove();
            }
          };
        });
      }

      addTicketType?.addEventListener("click", () => {
        if (!ticketTypes || !template) return;
        const maxTicketTypes = Number(ticketTypes.dataset.maxTicketTypes || 0);
        if (maxTicketTypes && document.querySelectorAll(".ticket-type-row").length >= maxTicketTypes) return;
        ticketTypes.insertAdjacentHTML("beforeend", template.innerHTML);
        wireTicketRemovers();
      });

      const welcomeTitle = document.querySelector("[name='welcomeTitle']");
      const welcomeMessage = document.querySelector("[name='welcomeMessage']");
      const welcomeColor = document.querySelector("[name='welcomeColor']");
      const welcomeImageUrl = document.querySelector("[name='welcomeImageUrl']");
      const welcomePreview = document.querySelector("[data-welcome-preview]");
      const welcomePreviewTitle = document.querySelector("[data-welcome-preview-title]");
      const welcomePreviewMessage = document.querySelector("[data-welcome-preview-message]");
      const welcomePreviewImage = document.querySelector("[data-welcome-preview-image]");
      const verifyText = document.querySelector("[name='verifyText']");
      const verifyButtonLabel = document.querySelector("[name='verifyButtonLabel']");
      const verifyAccentColor = document.querySelector("[name='verifyAccentColor']");
      const verifyImageUrl = document.querySelector("[name='verifyImageUrl']");
      const verifyPreview = document.querySelector("[data-verify-preview]");
      const verifyPreviewText = document.querySelector("[data-verify-preview-text]");
      const verifyPreviewButton = document.querySelector("[data-verify-preview-button]");
      const verifyPreviewImage = document.querySelector("[data-verify-preview-image]");

      function renderWelcomePreview() {
        if (!welcomePreview) return;
        const replacements = {
          "{user}": "@Itay",
          "{username}": "Itay",
          "{server}": "Bread Bot",
        };
        let message = welcomeMessage?.value || "";
        Object.entries(replacements).forEach(([key, value]) => {
          message = message.split(key).join(value);
        });

        welcomePreview.style.borderRightColor = welcomeColor?.value || "#2ecc71";
        welcomePreviewTitle.textContent = welcomeTitle?.value || "Welcome!";
        welcomePreviewMessage.textContent = message || "Hey @Itay, welcome to Bread Bot.";

        if (welcomePreviewImage) {
          const imageUrl = welcomeImageUrl?.value?.trim();
          welcomePreviewImage.style.display = imageUrl ? "block" : "none";
          if (imageUrl) welcomePreviewImage.src = imageUrl;
        }
      }

      [welcomeTitle, welcomeMessage, welcomeColor, welcomeImageUrl].forEach((field) => {
        field?.addEventListener("input", renderWelcomePreview);
      });

      function renderVerifyPreview() {
        if (!verifyPreview) return;
        verifyPreview.style.borderRightColor = verifyAccentColor?.value || "#f17100";
        verifyPreviewText.textContent = verifyText?.value || "Click the button to get verified";
        verifyPreviewButton.textContent = verifyButtonLabel?.value || "Verify";

        if (verifyPreviewImage) {
          const imageUrl = verifyImageUrl?.value?.trim();
          verifyPreviewImage.style.display = imageUrl ? "block" : "none";
          if (imageUrl) verifyPreviewImage.src = imageUrl;
        }
      }

      [verifyText, verifyButtonLabel, verifyAccentColor, verifyImageUrl].forEach((field) => {
        field?.addEventListener("input", renderVerifyPreview);
      });

      document.querySelectorAll(".file-upload input[type='file']").forEach((input) => {
        const fileName = input.closest(".file-upload")?.querySelector(".file-name");
        input.addEventListener("change", () => {
          if (!fileName) return;
          fileName.textContent = input.files?.[0]?.name || fileName.dataset.emptyLabel || "No file selected";
        });
      });

      renderWelcomePreview();
      renderVerifyPreview();
      wireTicketRemovers();
      showSection(location.hash ? location.hash.slice(1) : "home");
    });
  </script>
  <script src="/assets/i18n.js?v=bread-bot-2"></script>
</body>
</html>`;
}

app.get("/login", (req, res, next) => {
  if (req.route.path !== "/login") return next();
  const isDiscordLoginReady = Boolean(process.env.CLIENT_ID && DISCORD_CLIENT_SECRET);
  res.send(layout("Login", `
    <div class="card login-hero">
      <h1 class="login-title">Bread Bot</h1>
      <p class="home-subtitle">The official dashboard for managing Bread Bot: tickets, verification, welcome messages, help, and private chats.</p>
      <a class="button" href="/auth/discord">Login with Discord</a>
      <a class="button" href="/invite">Add Bread Bot to your server</a>
      ${isDiscordLoginReady ? "" : `
        <p class="muted">Discord login needs one more setup step before it can finish logging in.</p>
        <p>Add <code>DISCORD_CLIENT_SECRET</code> to your <code>.env</code> file.</p>
        <p class="muted">Redirect URL for Discord Developer Portal:</p>
        <pre>${DISCORD_REDIRECT_URI}</pre>
      `}
    </div>
  `));
});

app.get("/auth/discord", (req, res) => {
  if (!process.env.CLIENT_ID) {
    res.redirect("/login");
    return;
  }

  const state = crypto.randomBytes(24).toString("hex");
  oauthStates.add(state);
  setCookie(res, "discord_oauth_state", state, "; Max-Age=600");

  res.redirect(getDiscordLoginUrl(state));
});

app.get("/invite", (req, res) => {
  if (!process.env.CLIENT_ID) {
    res.redirect("/login");
    return;
  }

  res.redirect(getBotInviteUrl());
});

app.get("/premium", (req, res) => {
  res.send(layout("Premium", `
    <div class="card login-hero">
      <h1 class="login-title">Bread Bot Premium</h1>
      <p class="home-subtitle">Unlock the advanced server tools for your Discord community.</p>
      <div class="price">$2.50 <span class="muted" style="font-size:16px;font-weight:400;">/ month</span></div>
      <ul class="feature-list">
        <li>Unlimited ticket types ${premiumBadge()}</li>
        <li>Ticket transcripts ${premiumBadge()}</li>
        <li>Giveaways ${premiumBadge()}</li>
        <li>Private Chat with custom panel design ${premiumBadge()}</li>
        <li>Unlimited blocked words for Anti-spam ${premiumBadge()}</li>
        <li>Welcome images ${premiumBadge()}</li>
      </ul>
      <p class="muted">Payments are not connected yet. Premium is currently enabled manually by the bot owner.</p>
      <a class="button" href="/login">Open dashboard</a>
      <a class="button secondary" href="/invite">Add Bread Bot to your server</a>
    </div>
  `, getSession(req)));
});

app.get("/premium-status/:guildId", requireAuth, requireGuildAdmin, (req, res) => {
  const { guildId } = req.params;
  const config = getGuildConfig(guildId);
  res.json({
    guildId,
    premium: isPremiumGuild(guildId),
    privateChat: config.features.editBattles,
    giveaways: config.features.giveaways,
    verifyRoleId: config.verifiedRoleId,
  });
});

app.get("/terms", (req, res) => {
  res.send(layout("Terms of Service", `
    <div class="card">
      <h1>Terms of Service</h1>
      <p class="muted">Last updated: May 23, 2026</p>
      <p>By inviting or using Bread Bot, you agree to these terms.</p>
      <h2>Use of the Bot</h2>
      <p>Bread Bot provides Discord server tools such as tickets, verification, welcome messages, giveaways, moderation, music, and dashboard settings. Server administrators are responsible for how they configure and use the bot in their servers.</p>
      <h2>Permissions</h2>
      <p>The bot may require Discord permissions such as managing roles, channels, messages, and voice connections. Only grant permissions that you are comfortable giving to the bot.</p>
      <h2>Content and Conduct</h2>
      <p>You may not use the bot to harass users, break Discord's Terms of Service, distribute illegal content, or abuse Discord systems. We may disable access for servers that misuse the bot.</p>
      <h2>Availability</h2>
      <p>The bot is provided as-is. We try to keep it online, but we do not guarantee uninterrupted service, error-free operation, or permanent data availability.</p>
      <h2>Premium Features</h2>
      <p>If premium features are offered in the future, the payment terms, feature limits, and refund rules will be shown before purchase.</p>
      <h2>Changes</h2>
      <p>These terms may be updated from time to time. Continued use of the bot after changes means you accept the updated terms.</p>
      <h2>Contact</h2>
      <p>For support or questions, contact the bot owner through the official Discord support server or dashboard contact method when available.</p>
    </div>
  `));
});

app.get("/privacy", (req, res) => {
  res.send(layout("Privacy Policy", `
    <div class="card">
      <h1>Privacy Policy</h1>
      <p class="muted">Last updated: May 23, 2026</p>
      <p>This policy explains what information Bread Bot stores and uses.</p>
      <h2>Information We Store</h2>
      <p>The bot may store Discord IDs for servers, channels, roles, users, ticket settings, giveaway participants, and dashboard configuration. Ticket transcripts may include message content when transcript logging is enabled by server administrators.</p>
      <h2>How Information Is Used</h2>
      <p>Information is used to provide bot features, save server settings, manage tickets, run giveaways, handle moderation, and show dashboard controls to authorized administrators.</p>
      <h2>Who Can Access Settings</h2>
      <p>The dashboard is limited to users who have Administrator permission in the Discord server. Server administrators control their own server configuration.</p>
      <h2>Data Removal</h2>
      <p>Server administrators can disable features and remove stored configuration where dashboard controls are available. For additional deletion requests, contact the bot owner.</p>
      <h2>Third Parties</h2>
      <p>The bot uses Discord services and may use hosting providers such as Render. Discord login uses OAuth to confirm identity and server administrator access.</p>
      <h2>Contact</h2>
      <p>For privacy questions, contact the bot owner through the official Discord support server or dashboard contact method when available.</p>
    </div>
  `));
});

app.get("/auth/discord/callback", async (req, res) => {
  const { code, state } = req.query;
  const savedState = parseCookies(req).discord_oauth_state;

  if (!code || !state || state !== savedState || !oauthStates.has(state)) {
    res.status(400).send(layout("Login failed", `<div class="card">Invalid Discord login state. <a href="/login">Try again</a></div>`));
    return;
  }

  oauthStates.delete(state);
  clearCookie(res, "discord_oauth_state");

  if (!DISCORD_CLIENT_SECRET) {
    res.status(500).send(layout("Login setup needed", `
      <div class="card">
        <h2>Almost done</h2>
        <p>Discord approved the login, but the dashboard still needs <code>DISCORD_CLIENT_SECRET</code> in <code>.env</code> to finish.</p>
        <p class="muted">Redirect URL:</p>
        <pre>${DISCORD_REDIRECT_URI}</pre>
        <a href="/login">Back to login</a>
      </div>
    `));
    return;
  }

  try {
    const token = await exchangeDiscordCode(code);
    const [user, discordGuilds] = await Promise.all([
      discordFetch("/users/@me", token.access_token),
      discordFetch("/users/@me/guilds", token.access_token),
    ]);

    const sessionId = crypto.randomBytes(32).toString("hex");
    sessions.set(sessionId, {
      user,
      adminGuildIds: getAdminGuildIds(discordGuilds),
      createdAt: Date.now(),
    });

    setCookie(res, "dashboard_session", sessionId, "; Max-Age=604800");
    res.redirect("/");
  } catch (error) {
    console.error(error);
    res.status(500).send(layout("Login failed", `
      <div class="card">
        <h2>Discord login failed</h2>
        <p>Check <code>DISCORD_CLIENT_SECRET</code> and the OAuth2 Redirect URL in Discord Developer Portal.</p>
        <p class="muted">Redirect URL must be exactly:</p>
        <pre>${DISCORD_REDIRECT_URI}</pre>
        <a href="/login">Try again</a>
      </div>
    `));
  }
});

app.post("/login", (req, res) => {
  res.redirect("/auth/discord");
});

app.post("/logout", (req, res) => {
  const sessionId = parseCookies(req).dashboard_session;
  if (sessionId) sessions.delete(sessionId);
  clearCookie(res, "dashboard_session");
  res.redirect("/login");
});

app.post("/switch-account", (req, res) => {
  const sessionId = parseCookies(req).dashboard_session;
  if (sessionId) sessions.delete(sessionId);
  clearCookie(res, "dashboard_session");
  res.redirect("/auth/discord");
});

app.get("/robots.txt", (req, res) => {
  res.type("text/plain").send([
    "User-agent: *",
    "Allow: /",
    `Sitemap: ${BASE_URL}/sitemap.xml`,
    "",
  ].join("\n"));
});

app.get("/sitemap.xml", (req, res) => {
  res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${BASE_URL}/login</loc>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>`);
});

app.get("/legacy-login-disabled", (req, res) => {
  res.send(layout("Login", `
    <div class="card">
      <h2>Dashboard login</h2>
      <form method="post" action="/login">
        <label>Password</label>
        <input type="password" name="password" autofocus>
        <button type="submit">Login</button>
      </form>
      <p class="muted">Default: admin. It is recommended to set DASHBOARD_PASSWORD in the .env file.</p>
    </div>
  `));
});

app.post("/login", (req, res) => {
  if (req.body.password !== PASSWORD) {
    res.status(401).send(layout("Login failed", `<div class="card">Incorrect password. <a href="/login">Try again</a></div>`));
    return;
  }
  res.setHeader("Set-Cookie", `dashboard_auth=${PASSWORD}; HttpOnly; SameSite=Lax; Path=/`);
  res.redirect("/");
});

app.get("/", requireAuth, async (req, res) => {
  const session = getSession(req);
  const guilds = [...client.guilds.cache.values()].filter((guild) => session.adminGuildIds.includes(guild.id));
  res.send(layout("Dashboard", `
    <div class="card">
      <h1>Bread Bot</h1>
      <p class="muted">Choose the server where you want to manage Bread Bot settings.</p>
      <div class="grid">
        ${guilds.map((guild) => `<a class="card" href="/guild/${guild.id}">${guild.name}<br><span class="muted">${guild.id}</span></a>`).join("") || "<p>הבוט לא נמצא באף שרת.</p>"}
      </div>
    </div>
  `, session));
});

app.get("/guild/:guildId", requireAuth, requireGuildAdmin, async (req, res) => {
  const { guildId } = req.params;
  const savedMessage = req.query.saved === "1"
    ? `<div class="card"><strong>נשמר.</strong> ההגדרות עודכנו.</div>`
    : "";
  const guild = client.guilds.cache.get(guildId);
  const premium = isPremiumGuild(guildId);
  const config = applyPlanLimits(guildId, getGuildConfig(guildId));
  if (!guild) {
    res.status(404).send(layout("Server not found", `<div class="card">הבוט לא נמצא בשרת הזה. <a href="/">חזרה</a></div>`));
    return;
  }

  await Promise.all([
    guild.channels.fetch().catch(console.error),
    guild.roles.fetch().catch(console.error),
  ]);

  const categoryOptions = getCategoryOptions(guild);
  const textChannelOptions = getTextChannelOptions(guild);
  const battlePollChannelOptions = textChannelOptions.filter((option) =>
    guild.channels.cache.get(option.id)?.type === ChannelType.GuildText);
  const roleOptions = getRoleOptions(guild);
  const endedGiveaways = premium ? Object.values(readGiveaways())
    .filter((giveaway) => giveaway.guildId === guildId && giveaway.ended)
    .sort((a, b) => Number(b.endedAt || b.endAt || 0) - Number(a.endedAt || a.endAt || 0)) : [];
  const endedGiveawayOptions = endedGiveaways.map((giveaway) => ({
    id: giveaway.id,
    label: `${giveaway.prize} - ${giveaway.winnerIds?.length ? giveaway.winnerIds.map((userId) => `@${userId}`).join(", ") : "אין זוכים"}`,
  }));

  res.send(layout("Guild Settings", `
    <form method="post" class="guild-shell" enctype="multipart/form-data">
      <aside class="card side-nav">
        <a href="/">חזרה לשרתים</a>
        <h2 class="side-title">${escapeHtml(guild.name)}</h2>
        <p class="muted">${guildId}</p>
        <p class="muted">Plan: ${premium ? "Premium" : "Free"}</p>
        <a class="nav-link active" href="#home">בית</a>
        <a class="nav-link" href="#features">הפעלה / ביטול</a>
        <a class="nav-link" href="#tickets">טיקטים</a>
        <a class="nav-link" href="#verify">אימות</a>
        <a class="nav-link" href="#welcome">ברוכים הבאים</a>
        <a class="nav-link" href="#giveaways">Giveaways</a>
        <a class="nav-link" href="#music">מוזיקה</a>
        <a class="nav-link" href="#moderation">אבטחה</a>
        <a class="nav-link" href="#help">עזרה</a>
        <a class="nav-link" href="#edit-battles">Private Chat</a>
        <div class="save-row">
          <button type="submit">שמור הגדרות</button>
        </div>
      </aside>

      <section>
        ${savedMessage}
        <div id="home" class="panel-section active">
          <div class="home-hero">
            <h1 class="home-title">Bread Bot</h1>
            <p class="home-subtitle">Manage your server through the Bread Bot dashboard. Use the side sections to configure tickets, verification, Welcome, and the rest of the systems clearly.</p>
            <p class="muted">Current plan: <strong>${premium ? "Premium" : "Free"}</strong></p>
            <div class="card">
              <h2>Bot replies</h2>
              <p class="muted">Bot messages are always in English. Hebrew custom message text uses the English default instead.</p>
            </div>
            <p class="muted">Debug: Guild ID <strong>${escapeHtml(guildId)}</strong> | Premium <strong>${premium ? "true" : "false"}</strong> | Private Chat <strong>${config.features.editBattles ? "true" : "false"}</strong> | Giveaways <strong>${config.features.giveaways ? "true" : "false"}</strong></p>
            <div class="stat-grid">
              <div class="stat"><strong>${config.features.tickets ? "פעיל" : "כבוי"}</strong><span class="muted">מערכת טיקטים</span></div>
              <div class="stat"><strong>${config.features.verify ? "פעיל" : "כבוי"}</strong><span class="muted">Verify</span></div>
              <div class="stat"><strong>${config.features.welcome ? "פעיל" : "כבוי"}</strong><span class="muted">Welcome</span></div>
              <div class="stat"><strong>${config.features.help ? "פעיל" : "כבוי"}</strong><span class="muted">Help</span></div>
              <div class="stat"><strong>${config.features.giveaways ? "פעיל" : "כבוי"}</strong><span class="muted">Giveaways</span></div>
              <div class="stat"><strong>${config.features.moderation ? "פעיל" : "כבוי"}</strong><span class="muted">אבטחה</span></div>
              <div class="stat"><strong>${config.features.music ? "פעיל" : "כבוי"}</strong><span class="muted">Music</span></div>
            </div>
          </div>
        </div>

        <div id="features" class="panel-section card">
          <h2>הפעלה / ביטול</h2>
          <p class="muted">Free includes Tickets up to 3 types, Verify, basic Welcome, Music, and Anti-spam up to 15 blocked words. Premium unlocks unlimited ticket types, Transcript, Giveaways, Private Chat, unlimited blocked words, and Welcome images.</p>
          ${checkbox("featureVerify", "Verify", config.features.verify)}
          ${checkbox("featureWelcome", "Welcome", config.features.welcome)}
          ${checkbox("featureHelp", "Help / !help", config.features.help)}
          ${checkbox("featureTickets", "מערכת טיקטים", config.features.tickets)}
          ${!premium ? premiumNotice("Private Chat and Giveaways") : ""}
          ${checkbox("featureEditBattles", "Private Chat", config.features.editBattles, "1", { disabled: !premium })} ${premiumBadge()}
          ${checkbox("featureGiveaways", "Giveaways", config.features.giveaways, "1", { disabled: !premium })} ${premiumBadge()}
          ${checkbox("featureModeration", "חסימת קללות ואנטי ספאם", config.features.moderation)}
          ${checkbox("featureMusic", "מערכת מוזיקה", config.features.music)}
        </div>

        <div id="tickets" class="panel-section card">
          <h2>טיקטים</h2>
          <h3>ההודעה הראשית</h3>
          <label>כותרת ההודעה</label>
          ${textInput("ticketPanelTitle", config.ticketPanelTitle, "פתיחת טיקטים")}
          <label>טקסט ההודעה</label>
          ${textArea("ticketPanelDescription", config.ticketPanelDescription, "כתוב כאן מה המשתמשים צריכים לדעת לפני פתיחת טיקט.")}
          <label>תמונה להודעת הטיקטים</label>
          ${textInput("ticketPanelImageUrl", config.ticketPanelImageUrl, "https://example.com/image.png")}
          <label>או העלאת תמונה מהמחשב</label>
          ${fileInput("ticketPanelImageFile")}
          <label>איך להציג את נושאי הטיקטים</label>
          ${select("ticketPanelDisplayMode", [
            { id: "buttons", label: "כפתורים" },
            { id: "select", label: "רשימה נפתחת" },
          ], config.ticketPanelDisplayMode || "buttons", "כפתורים")}
          <label>חדר שבו תופיע הודעת הטיקטים</label>
          ${select("ticketPanelChannelId", textChannelOptions, config.ticketPanelChannelId, "החדר שבו מריצים /setup-ticket")}
          <button type="submit" class="button secondary" formaction="/guild/${guildId}/send-ticket-panel" formmethod="post">שלח הודעת טיקטים עכשיו</button>
          <label>איך לקרוא לחדר שנפתח</label>
          ${select("ticketNameMode", [
            { id: "number", label: "לפי מספר הטיקט" },
            { id: "user", label: "לפי שם המשתמש" },
            { id: "reason", label: "לפי הנושא שעליו פתחו" },
          ], config.ticketNameMode || "number", "לפי מספר הטיקט")}

          <h3>סוגי טיקטים וכפתורים</h3>
          <p class="muted">${premium ? `Premium allows unlimited ticket types. ${premiumBadge()}` : `Free plan allows up to 3 ticket types. Unlimited ticket types are Premium. ${premiumBadge()}`}</p>
          <div data-ticket-types data-max-ticket-types="${premium ? "" : FREE_TICKET_TYPE_LIMIT}">
            ${renderTicketTypeRows(config.ticketTypes || DEFAULT_CONFIG.ticketTypes)}
          </div>
          <button type="button" class="button secondary" data-add-ticket-type>הוסף סוג טיקט</button>
          ${!premium ? premiumNotice("more than 3 ticket types") : ""}
          <template id="ticket-type-template">
            <div class="ticket-type-row">
              <h4>New ticket type</h4>
              <input type="hidden" name="ticketTypeId" value="">
              <label>שם הכפתור</label>
              ${textInput("ticketTypeButtonLabel", "", "פתח טיקט")}
              <label>צבע הכפתור</label>
              ${select("ticketTypeButtonStyle", [
                { id: "primary", label: "כחול" },
                { id: "secondary", label: "אפור" },
                { id: "success", label: "ירוק" },
                { id: "danger", label: "אדום" },
              ], "primary", "כחול")}
              <label>תחילת שם החדר</label>
              ${textInput("ticketTypeChannelPrefix", "", "ticket")}
              <label>כותרת בתוך הטיקט</label>
              ${textInput("ticketTypeEmbedTitle", "", "New ticket")}
              <label>הודעה בתוך הטיקט</label>
              ${textArea("ticketTypeIntro", "", "Write what the user will see inside the ticket.")}
              <button type="button" class="button secondary" data-remove-ticket-type>מחק סוג טיקט</button>
            </div>
          </template>

          <h3>הרשאות ומיקום</h3>
          <label>קטגוריית טיקטים</label>
          ${select("ticketCategoryId", categoryOptions, config.ticketCategoryId, "צור אוטומטית / בלי קטגוריה")}
          <label>Ticket transcript channel ${premiumBadge()}</label>
          ${!premium ? premiumNotice("Ticket transcripts") : ""}
          ${select("ticketTranscriptChannelId", textChannelOptions, config.ticketTranscriptChannelId, "לא לשלוח Transcript")}
          <label>רול שיכול לפתוח טיקט</label>
          ${select("ticketOpenRoleId", roleOptions, config.ticketOpenRoleId, "כולם יכולים לפתוח")}
          <label>רולים שיכולים לקחת/לסגור טיקט</label>
          ${multiSelect("staffRoleIds", roleOptions, config.staffRoleIds || [])}
        </div>

        <div id="verify" class="panel-section card">
          <h2>אימות</h2>
          <label>רול Verify</label>
          ${select("verifiedRoleId", roleOptions, config.verifiedRoleId, "לא מוגדר")}
          <label>חדר הודעת Verify</label>
          ${select("verifyPanelChannelId", textChannelOptions, config.verifyPanelChannelId, "בחר חדר לשליחה מהאתר")}
          <label>טקסט הודעת Verify</label>
          ${textArea("verifyText", config.verifyText, "Click the button to get verified")}
          <label>שם הכפתור</label>
          ${textInput("verifyButtonLabel", config.verifyButtonLabel, "Verify")}
          <label>צבע ההודעה</label>
          ${colorInput("verifyAccentColor", config.verifyAccentColor || "#f17100")}
          <label>תמונה בהודעת Verify</label>
          ${textInput("verifyImageUrl", config.verifyImageUrl, "https://example.com/image.png")}
          <label>או העלאת תמונה מהמחשב</label>
          ${fileInput("verifyImageFile")}
          <div class="verify-preview" data-verify-preview>
            <p data-verify-preview-text>${escapeHtml(config.verifyText || "Click the button to get verified")}</p>
            <img data-verify-preview-image src="${escapeHtml(config.verifyImageUrl || "")}" alt="תמונת Verify">
            <span class="verify-preview-button" data-verify-preview-button>${escapeHtml(config.verifyButtonLabel || "Verify")}</span>
          </div>
          <button type="submit" class="button secondary" formaction="/guild/${guildId}/send-verify-panel" formmethod="post">שלח הודעת Verify עכשיו</button>
        </div>

        <div id="welcome" class="panel-section card">
          <h2>ברוכים הבאים</h2>
          <label>חדר Welcome</label>
          ${select("welcomeChannelId", textChannelOptions, config.welcomeChannelId, "לא מוגדר")}
          <label>כותרת ההודעה</label>
          ${textInput("welcomeTitle", config.welcomeTitle, "Welcome!")}
          <label>הודעת Welcome</label>
          ${textArea("welcomeMessage", config.welcomeMessage, "Hey {user}, welcome to **{server}**.")}
          <p class="muted">אפשר להשתמש ב־{user}, {username}, {server} בתוך ההודעה.</p>
          <label>צבע ההודעה</label>
          ${colorInput("welcomeColor", config.welcomeColor)}
          <label>Welcome image ${premiumBadge()}</label>
          ${!premium ? premiumNotice("Welcome images") : ""}
          ${textInput("welcomeImageUrl", config.welcomeImageUrl, "https://example.com/image.png")}
          <label>או העלאת תמונה מהמחשב</label>
          ${fileInput("welcomeImageFile")}
          <div class="welcome-preview" data-welcome-preview>
            <div>
              <h3 data-welcome-preview-title>${escapeHtml(config.welcomeTitle || "Welcome!")}</h3>
              <p data-welcome-preview-message>${escapeHtml(config.welcomeMessage || "Hey {user}, welcome to **{server}**.")}</p>
            </div>
            <img class="welcome-avatar" src="https://cdn.discordapp.com/embed/avatars/0.png" alt="תמונת פרופיל">
            <img class="welcome-preview-image" data-welcome-preview-image src="${escapeHtml(config.welcomeImageUrl || "")}" alt="תמונת Welcome">
          </div>
          <button type="submit" class="button secondary" formaction="/guild/${guildId}/send-welcome-panel" formmethod="post">שלח הודעת Welcome עכשיו</button>
        </div>

        <div id="help" class="panel-section card">
          <h2>עזרה</h2>
          <p class="muted">מערכת העזרה משתמשת ברולי הצוות שהגדרת במדור הטיקטים. מי שיש לו אחד מהרולים האלה יכול לקחת פניות עזרה.</p>
        </div>

        <div id="music" class="panel-section card">
          <h2>Music</h2>
          <p class="muted">Music commands work in a voice channel. Join a voice channel first, then use these commands in Discord.</p>
          <div class="choice-list">
            <p><code>/music play url</code> - Play a song from a link</p>
            <p><code>/music queue</code> - Show the music queue</p>
            <p><code>/music skip</code> - Skip to the next song</p>
            <p><code>/music stop</code> - Stop playback and clear the queue</p>
            <p><code>/music leave</code> - Disconnect the bot from the voice channel</p>
          </div>
        </div>

        <div id="moderation" class="panel-section card">
          <h2>אבטחה</h2>
          <label>חדר לוגים</label>
          ${select("moderationLogChannelId", textChannelOptions, config.moderationLogChannelId, "לא לשלוח לוגים")}
          <h3>חסימת קללות</h3>
          <label>מילים אסורות</label>
          ${textArea("blockedWords", (config.blockedWords || []).join("\n"), "כל מילה בשורה נפרדת")}
          <p class="muted">${premium ? `Premium allows unlimited blocked words. ${premiumBadge()}` : `Free plan allows up to 15 blocked words. Unlimited blocked words are Premium. ${premiumBadge()}`}</p>
          <label>הודעה למשתמש אחרי מחיקה</label>
          ${textInput("blockedWordsMessage", config.blockedWordsMessage, "The message was deleted because it contains a blocked word.")}
          <h3>אנטי ספאם</h3>
          <label>כמה הודעות מותר לשלוח</label>
          ${textInput("antiSpamMaxMessages", config.antiSpamMaxMessages, "5")}
          <label>בתוך כמה שניות</label>
          ${textInput("antiSpamWindowSeconds", config.antiSpamWindowSeconds, "6")}
          <label>הודעה למשתמש אחרי ספאם</label>
          ${textInput("antiSpamMessage", config.antiSpamMessage, "Please do not spam.")}
        </div>

        <div id="giveaways" class="panel-section card">
          <h2>Giveaways ${premiumBadge()}</h2>
          ${!premium ? premiumNotice("Giveaways") : ""}
          <label>חדר ההגרלות</label>
          ${select("giveawayChannelId", textChannelOptions, config.giveawayChannelId, "בחר חדר לשליחת הגרלה")}
          <label>פרס</label>
          ${textInput("giveawayPrize", config.giveawayPrize, "Nitro / Role / Prize")}
          <label>תיאור ההגרלה</label>
          ${textArea("giveawayDescription", config.giveawayDescription, "Click the button to join the giveaway.")}
          <label>מספר זוכים</label>
          ${textInput("giveawayWinnerCount", config.giveawayWinnerCount, "1")}
          <label>כמה דקות ההגרלה תישאר פתוחה</label>
          ${textInput("giveawayDurationMinutes", config.giveawayDurationMinutes, "60")}
          <label>תמונה להגרלה</label>
          ${textInput("giveawayImageUrl", config.giveawayImageUrl, "https://example.com/image.png")}
          <label>או העלאת תמונה מהמחשב</label>
          ${fileInput("giveawayImageFile")}
          <button type="submit" class="button secondary" formaction="/guild/${guildId}/send-giveaway" formmethod="post">שלח Giveaway עכשיו</button>

          <h3>רירול לזוכה</h3>
          <label>בחר הגרלה שהסתיימה</label>
          ${select("rerollGiveawayId", endedGiveawayOptions, "", endedGiveawayOptions.length ? "בחר הגרלה" : "אין הגרלות שהסתיימו")}
          <button type="submit" class="button secondary" formaction="/guild/${guildId}/reroll-giveaway" formmethod="post">עשה רירול לזוכה</button>
        </div>

        <div id="edit-battles" class="panel-section card">
          <h2>Private Chat ${premiumBadge()}</h2>
          ${!premium ? premiumNotice("Private Chat") : ""}
          <label>Private Chat panel channel</label>
          ${select("editBattlePanelChannelId", textChannelOptions, config.editBattlePanelChannelId, "החדר שבו מפעילים")}
          ${premium ? `
            <h3>עיצוב הודעת Private Chat</h3>
            <label>כותרת ההודעה</label>
            ${textInput("privateChatPanelTitle", config.privateChatPanelTitle, "Private Chat")}
            <label>תיאור ההודעה</label>
            ${textArea("privateChatPanelDescription", config.privateChatPanelDescription, "הסבר למשתמשים כיצד לפתוח שיחה פרטית.")}
            <label>מילת סגירה לצ׳אט הפרטי (בלי סימן !)</label>
            ${textInput("privateChatCloseCommand", config.privateChatCloseCommand, "done")}
            <p class="muted">הבוט יסגור את החדר רק אחרי ששני המשתמשים יכתבו ! ואחריו את אותה מילה. לדוגמה: !done</p>
            <label>החדר שבו יפורסם סקר התוצאות</label>
            ${select("privateChatResultsChannelId", battlePollChannelOptions, config.privateChatResultsChannelId, "בחר חדר לסקר הקרב")}
            <p class="muted">לאחר ששני המשתתפים יבחרו סרטונים שונים, הבוט יפרסם כאן הצבעה על מי ניצח. לבוט נדרשות בחדר הרשאות Send Messages ו־Send Polls.</p>
            <label>צבע ההודעה</label>
            ${colorInput("privateChatPanelColor", config.privateChatPanelColor)}
            <label>טקסט הכפתור</label>
            ${textInput("privateChatButtonLabel", config.privateChatButtonLabel, "Start Private Chat")}
            <label>צבע הכפתור</label>
            ${select("privateChatButtonStyle", [
              { id: "primary", label: "כחול" },
              { id: "secondary", label: "אפור" },
              { id: "success", label: "ירוק" },
              { id: "danger", label: "אדום" },
            ], config.privateChatButtonStyle || "primary", "כחול")}
            <label>Random match button text</label>
            ${textInput("privateChatRandomButtonLabel", config.privateChatRandomButtonLabel, "Random Private Chat")}
            <label>Random match button color</label>
            ${select("privateChatRandomButtonStyle", [
              { id: "primary", label: "כחול" },
              { id: "secondary", label: "אפור" },
              { id: "success", label: "ירוק" },
              { id: "danger", label: "אדום" },
            ], config.privateChatRandomButtonStyle || "success", "ירוק")}
            <label>Invitations button text</label>
            ${textInput("privateChatInvitationsButtonLabel", config.privateChatInvitationsButtonLabel, "My Invitations")}
            <label>תמונה להודעה</label>
            ${textInput("privateChatPanelImageUrl", config.privateChatPanelImageUrl, "https://example.com/image.png")}
            <label>או העלאת תמונה מהמחשב</label>
            ${fileInput("privateChatPanelImageFile")}
          ` : ""}
          <button type="submit" class="button secondary" formaction="/guild/${guildId}/send-edit-battle-panel" formmethod="post">Send Private Chat panel now</button>
        </div>
      </section>
    </form>
  `, getSession(req)));
});

app.post("/guild/:guildId", requireAuth, requireGuildAdmin, imageUpload, (req, res) => {
  setGuildConfig(req.params.guildId, buildGuildConfigFromBody(req.body, req.files, req.params.guildId));
  res.redirect(`/guild/${req.params.guildId}?saved=1`);
});

app.post("/guild/:guildId/send-ticket-panel", requireAuth, requireGuildAdmin, imageUpload, async (req, res) => {
  const { guildId } = req.params;
  setGuildConfig(guildId, buildGuildConfigFromBody(req.body, req.files, guildId));

  const guild = client.guilds.cache.get(guildId);
  const config = getGuildConfig(guildId);
  const channel = guild ? await getWritableTextChannel(guild, config.ticketPanelChannelId) : null;
  if (!guild || !channel) {
    res.status(400).send(sendResultPage("לא נשלח", "צריך לבחור חדר תקין להודעת הטיקטים.", guildId, "tickets"));
    return;
  }

  for (const panel of buildTicketPanelMessages(guildId)) {
    await channel.send(panel);
  }

  res.send(sendResultPage("נשלח", "הודעת הטיקטים נשלחה לחדר שבחרת.", guildId, "tickets"));
});

app.post("/guild/:guildId/send-verify-panel", requireAuth, requireGuildAdmin, imageUpload, async (req, res) => {
  const { guildId } = req.params;
  setGuildConfig(guildId, buildGuildConfigFromBody(req.body, req.files, guildId));

  const guild = client.guilds.cache.get(guildId);
  const config = getGuildConfig(guildId);
  const channel = guild ? await getWritableTextChannel(guild, config.verifyPanelChannelId) : null;
  if (!guild || !channel) {
    res.status(400).send(sendResultPage("לא נשלח", "צריך לבחור חדר תקין להודעת Verify.", guildId, "verify"));
    return;
  }

  await channel.send(buildVerifyPanel(guildId));
  res.send(sendResultPage("נשלח", "הודעת Verify נשלחה לחדר שבחרת.", guildId, "verify"));
});

app.post("/guild/:guildId/send-welcome-panel", requireAuth, requireGuildAdmin, imageUpload, async (req, res) => {
  const { guildId } = req.params;
  setGuildConfig(guildId, buildGuildConfigFromBody(req.body, req.files, guildId));

  const guild = client.guilds.cache.get(guildId);
  const config = getGuildConfig(guildId);
  const channel = guild ? await getWritableTextChannel(guild, config.welcomeChannelId) : null;
  if (!guild || !channel) {
    res.status(400).send(sendResultPage("לא נשלח", "צריך לבחור חדר Welcome תקין.", guildId, "welcome"));
    return;
  }

  await channel.send(buildWelcomeMessage(guild));
  res.send(sendResultPage("נשלח", "הודעת Welcome נשלחה לחדר שבחרת.", guildId, "welcome"));
});

app.post("/guild/:guildId/send-edit-battle-panel", requireAuth, requireGuildAdmin, imageUpload, async (req, res) => {
  const { guildId } = req.params;
  if (!isPremiumGuild(guildId)) {
    res.status(403).send(sendResultPage("Premium required", "Private Chat is a Premium feature.", guildId, "edit-battles"));
    return;
  }
  setGuildConfig(guildId, buildGuildConfigFromBody(req.body, req.files, guildId));

  const guild = client.guilds.cache.get(guildId);
  const config = getGuildConfig(guildId);
  const channel = guild ? await getWritableTextChannel(guild, config.editBattlePanelChannelId) : null;
  if (!guild || !channel) {
    res.status(400).send(sendResultPage("Not sent", "Choose a valid channel for the Private Chat panel.", guildId, "edit-battles"));
    return;
  }

  await channel.send(buildEditBattlePanel(guildId));
  res.send(sendResultPage("Sent", "Private Chat panel was sent to the selected channel.", guildId, "edit-battles"));
});

app.post("/guild/:guildId/send-giveaway", requireAuth, requireGuildAdmin, imageUpload, async (req, res) => {
  const { guildId } = req.params;
  if (!isPremiumGuild(guildId)) {
    res.status(403).send(sendResultPage("Premium required", "Giveaways are a Premium feature.", guildId, "giveaways"));
    return;
  }
  setGuildConfig(guildId, buildGuildConfigFromBody(req.body, req.files, guildId));

  const guild = client.guilds.cache.get(guildId);
  const config = getGuildConfig(guildId);
  const channel = guild ? await getWritableTextChannel(guild, config.giveawayChannelId) : null;
  if (!guild || !channel) {
    res.status(400).send(sendResultPage("לא נשלח", "צריך לבחור חדר תקין להגרלה.", guildId, "giveaways"));
    return;
  }

  const giveawayId = crypto.randomBytes(8).toString("hex");
  const giveaway = {
    id: giveawayId,
    guildId,
    channelId: channel.id,
    messageId: "",
    prize: config.giveawayPrize || "New prize",
    description: config.giveawayDescription || "Click the button to join the giveaway.",
    winnerCount: Math.max(1, Number(config.giveawayWinnerCount || 1)),
    endAt: Date.now() + Math.max(1, Number(config.giveawayDurationMinutes || 60)) * 60000,
    imageUrl: config.giveawayImageUrl || "",
    participants: [],
    winnerIds: [],
    ended: false,
    createdAt: Date.now(),
  };

  const message = await channel.send(buildGiveawayMessage(giveaway));
  giveaway.messageId = message.id;
  setGiveaway(giveawayId, giveaway);

  res.send(sendResultPage("נשלח", "ה־Giveaway נשלח והבוט יבחר זוכים אוטומטית בזמן שהגדרת.", guildId, "giveaways"));
});

app.post("/guild/:guildId/reroll-giveaway", requireAuth, requireGuildAdmin, imageUpload, async (req, res) => {
  const { guildId } = req.params;
  if (!isPremiumGuild(guildId)) {
    res.status(403).send(sendResultPage("Premium required", "Giveaways are a Premium feature.", guildId, "giveaways"));
    return;
  }
  setGuildConfig(guildId, buildGuildConfigFromBody(req.body, req.files, guildId));

  const giveaway = getGiveaway(req.body.rerollGiveawayId);
  if (!giveaway || giveaway.guildId !== guildId || !giveaway.ended) {
    res.status(400).send(sendResultPage("לא בוצע", "צריך לבחור הגרלה שהסתיימה.", guildId, "giveaways"));
    return;
  }

  const newWinners = pickGiveawayWinners(giveaway.participants, Number(giveaway.winnerCount || 1), giveaway.winnerIds);
  if (!newWinners.length) {
    res.status(400).send(sendResultPage("לא בוצע", "אין משתתפים שאפשר לבחור מהם זוכה.", guildId, "giveaways"));
    return;
  }

  const updatedGiveaway = {
    ...giveaway,
    winnerIds: newWinners,
    rerolledAt: Date.now(),
  };
  setGiveaway(giveaway.id, updatedGiveaway);

  const guild = client.guilds.cache.get(guildId);
  const channel = guild ? await getWritableTextChannel(guild, giveaway.channelId) : null;
  if (channel) {
    const message = await channel.messages.fetch(giveaway.messageId).catch(() => null);
    if (message) {
      await message.edit(buildGiveawayMessage(updatedGiveaway)).catch(console.error);
    }
    await channel.send(botText(guildId,
      `Reroll for **${giveaway.prize}**! The new winners are: ${newWinners.map((userId) => `<@${userId}>`).join(", ")}`,
      `רירול להגרלה **${giveaway.prize}**! הזוכים החדשים: ${newWinners.map((userId) => `<@${userId}>`).join(", ")}`)).catch(console.error);
  }

  res.send(sendResultPage("רירול בוצע", "נבחר זוכה חדש וההודעה עודכנה בדיסקורד.", guildId, "giveaways"));
});

app.listen(PORT, () => {
  console.log(`Dashboard running on http://localhost:${PORT}`);
});

if (DISCORD_TOKEN) {
  client.login(DISCORD_TOKEN).catch((error) => {
    console.error("Dashboard Discord client login failed:", error);
  });
} else {
  console.error("Missing DISCORD_TOKEN. Dashboard is running, but Discord server list will be empty.");
}





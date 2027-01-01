require("./server");

const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags,
  ApplicationIntegrationType,
  InteractionContextType
} = require("discord.js");
const {
  loadHandicapData,
  listGames,
  calculateHandicap
} = require("./handicap");
const { Pool } = require("pg");

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const GUILD_ID = process.env.DISCORD_GUILD_ID;
const DATABASE_URL = process.env.DATABASE_URL;

const pool = new Pool({
  connectionString: DATABASE_URL,
  max: 2,
  connectionTimeoutMillis: 15000,
  idleTimeoutMillis: 30000,
  keepAlive: true,
  statement_timeout: 10000
});

pool.on("error", (error) => {
  console.error("[DB] Pool error:", error);
  console.error("[DB] Pool error cause:", error.cause);
});

const version = "1.2.7b";

console.log(`ぽっぽ v${version}`);

let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const lag = now - lastTick - 1000;
  if (lag > 500) console.warn(`[event loop lag] ${lag}ms`);
  lastTick = now;
}, 1000);

if (!TOKEN || !CLIENT_ID) {
  throw new Error("DISCORD_TOKEN と DISCORD_CLIENT_ID を設定してください。");
}


const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

const finishPriority = {
  master: {
    "BULL": 195,
    "D16": 180,
    "D20": 150,
    "D18": 129,
    "D19": 118,
    "D17": 116,
    "T20": 140,
    "T19": 130,
    "T18": 119,
    "T17": 106,
    "T16": 170,
    "T15": 95,
    "D12": 116,
    "D14": 114,
    "D8": 104,
    "D4": 102,
    "D10": 88,
    "T14": 86,
    "D2": 84,
    "T12": 84,
    "D-BULL": 20
  },

  double: {
    "D16": 170,
    "D20": 150,
    "D18": 148,
    "D8": 146,
    "D4": 142,
    "D2": 130,
    "D12": 110,
    "D14": 105,
    "D10": 88,
    "D6": 86,
    "D19": 10,
    "D17": 10,
    "D13": 10,
    "D11": 10,
    "D9": 10,
    "D7": 10,
    "D5": 10,
    "D3": 10,
    "D1": 10,
    "D-BULL": 5,
  },

  open: {
    "D16": 110,
    "D20": 109,
    "D18": 108,
    "BULL": 105,
    "D12": 104,
    "D14": 103,
    "T20": 98,
    "T19": 96,
    "T18": 94,
    "T17": 92,
    "T16": 90,
    "D10": -300,
    "D9": -300,
    "D8": -300,
    "D7": -300,
    "D6": -300,
    "D5": -300,
    "D4": -300,
    "D3": -300,
    "D2": -300,
    "D1": -300,
  }
};

const firstDartPriority = {
  "BULL": 170,
  "T20": 130,
  "T19": 126,
  "T18": 122,
  "T17": 118,
  "T16": 114,
  "T15": 110,
  "S-BULL": -10,
  "D-BULL": -20
};

const goodRemainingBonus = {
  98: 80,
  64: 75,
  82: 75,
  92: 73,
  83: 70,
  89: 70,
  101: 70,
  104: 70,
  107: 70,
  110: 70,
  96: 70,
  93: 65
};

const sameTargetBonus = {
  secondDart: {
    sameNumber: 15,
    sameType: 4,
    sameTarget: 50
  },
  thirdDart: {
    sameNumber: 10,
    sameType: 2,
    sameTarget: 45
  }
};

const tripleEase = {
  20: 115,
  19: 96,
  18: 92,
  17: 88,
  16: 84,
  15: 80,
  14: 75,
  13: 30,
  12: 65,
  11: 30,
  10: 55,
  9: 50,
  8: 45,
  7: 40,
  6: 35,
  5: 30,
  4: 25,
  3: 20,
  2: 15,
  1: 10
};

const doubleEase = {
  16: 105,
  20: 98,
  18: 96,
  12: 94,
  14: 92,
  19: 90,
  17: 88,
  8: 86,
  4: 84,
  10: 82,
  6: 80,
  2: 78,
  3: 76,
  7: 74,
  9: 72,
  11: 70,
  13: 68,
  15: 66,
  5: 64,
  1: 62
};

function createDarts(bullMode) {
  const darts = [];

  for (let n = 1; n <= 20; n++) {
    darts.push({
      name: `S${n}`,
      score: n,
      type: "single",
      number: n
    });

    darts.push({
      name: `D${n}`,
      score: n * 2,
      type: "double",
      number: n
    });

    darts.push({
      name: `T${n}`,
      score: n * 3,
      type: "triple",
      number: n
    });
  }

  if (bullMode === "fat") {
    darts.push({
      name: "BULL",
      score: 50,
      type: "bull",
      number: null
    });
  } else {
    darts.push({
      name: "S-BULL",
      score: 25,
      type: "singleBull",
      number: null
    });

    darts.push({
      name: "D-BULL",
      score: 50,
      type: "doubleBull",
      number: null
    });
  }

  return darts;
}

function isValidFinish(dart, outMode) {
  if (outMode === "open") {
    return true;
  }

  if (outMode === "double") {
    return dart.type === "double" || dart.type === "doubleBull";
  }

  if (outMode === "master") {
    return (
      dart.type === "double" ||
      dart.type === "triple" ||
      dart.type === "bull" ||
      dart.type === "doubleBull"
    );
  }

  return false;
}

function canContinueAfterDart(remaining, outMode) {
  if (remaining <= 0) {
    return false;
  }

  if ((outMode === "double" || outMode === "master") && remaining === 1) {
    return false;
  }

  return true;
}

function getTargetEase(dart) {
  if (dart.type === "bull" || dart.type === "doubleBull") {
    return 120;
  }

  if (dart.type === "singleBull") {
    return 67;
  }

  if (dart.type === "triple") {
    return tripleEase[dart.number];
  }

  if (dart.type === "double") {
    return doubleEase[dart.number];
  }

  return 58 + Math.max(0, 20 - Math.abs(20 - dart.number)) * 0.35;
}

function getFinishPreference(dart, outMode) {
  return finishPriority[outMode]?.[dart.name] || 0;
}

function getFirstDartPriority(dart) {
  return firstDartPriority[dart.name] || 0;
}


function getSameTargetBonus(route, index) {
  if (index === 0) {
    return 0;
  }

  const current = route[index];
  const previous = route[index - 1];

  const bonus =
    index === 1
      ? sameTargetBonus.secondDart
      : sameTargetBonus.thirdDart;

  let score = 0;

  if (
    current.number !== null &&
    previous.number !== null &&
    current.number === previous.number
  ) {
    score += bonus.sameNumber;
  }

  if (
    current.type === previous.type &&
    current.type !== "singleBull" &&
    current.type !== "doubleBull" &&
    current.type !== "bull"
  ) {
    score += bonus.sameType;
  }

  if (current.name === previous.name) {
    score += bonus.sameTarget;
  }

  return score;
}

function getPossibleMissScores(dart) {
  if (dart.type === "bull" || dart.type === "doubleBull") {
    return [dart.score];
  }

  if (dart.type === "singleBull") {
    return [25, 50];
  }

  if (dart.type === "triple") {
    return [
      dart.score,
      dart.number,
      dart.number * 2
    ];
  }

  if (dart.type === "double") {
    const scores = [
      dart.score,
      dart.number
    ];

    if (dart.number > 1) {
      scores.push(dart.number - 1);
    }

    if (dart.number < 20) {
      scores.push(dart.number + 1);
    }

    return scores;
  }

  const scores = [dart.score];

  if (dart.number > 1) {
    scores.push(dart.number - 1);
  }

  if (dart.number < 20) {
    scores.push(dart.number + 1);
  }

  return scores;
}

function getBestContinuationQuality(
  remaining,
  dartsLeft,
  bullMode,
  outMode,
  darts,
  cache
) {
  if (remaining === 0) {
    return 120;
  }

  if (remaining < 0 || dartsLeft <= 0) {
    return -100;
  }

  const key = `${remaining}|${dartsLeft}|${bullMode}|${outMode}`;

  if (cache.has(key)) {
    return cache.get(key);
  }

  let best = -100;

  for (const dart of darts) {
    if (dart.score > remaining) {
      continue;
    }

    const next = remaining - dart.score;

    if (next === 0) {
      if (!isValidFinish(dart, outMode)) {
        continue;
      }

      const value =
        100 +
        getTargetEase(dart) * 0.6 +
        getFinishPreference(dart, outMode) * 0.3;

      if (value > best) {
        best = value;
      }

      continue;
    }

    if (dartsLeft <= 1 || !canContinueAfterDart(next, outMode)) {
      continue;
    }

    const continuation =
      getBestContinuationQuality(
        next,
        dartsLeft - 1,
        bullMode,
        outMode,
        darts,
        cache
      );

    const value =
      getTargetEase(dart) * 0.35 +
      continuation * 0.65;

    if (value > best) {
      best = value;
    }
  }

  cache.set(key, best);

  return best;
}

function getStabilityScore(
  remaining,
  dart,
  dartsLeft,
  bullMode,
  outMode,
  darts,
  cache,
  stabilityCache
) {
  const key =
    `${remaining}|${dart.name}|${dartsLeft}|${bullMode}|${outMode}`;

  if (stabilityCache.has(key)) {
    return stabilityCache.get(key);
  }

  const possibleScores = getPossibleMissScores(dart);
  const qualities = [];

  for (const score of possibleScores) {
    const next = remaining - score;

    if (next < 0) {
      qualities.push(-80);
      continue;
    }

    if (next === 0) {
      qualities.push(
        isValidFinish(dart, outMode) ? 120 : -80
      );
      continue;
    }

    if (dartsLeft <= 1) {
      qualities.push(-80);
      continue;
    }

    qualities.push(
      getBestContinuationQuality(
        next,
        dartsLeft - 1,
        bullMode,
        outMode,
        darts,
        cache
      )
    );
  }

  if (qualities.length === 0) {
    stabilityCache.set(key, -80);
    return -80;
  }

  const best = Math.max(...qualities);
  const average =
    qualities.reduce((sum, value) => sum + value, 0) /
    qualities.length;

  const result =
    best * 0.55 +
    average * 0.45;

  stabilityCache.set(key, result);

  return result;
}

function scoreRoute(
  route,
  startScore,
  bullMode,
  outMode,
  darts,
  cache,
  stabilityCache
) {
  let remaining = startScore;
  let score = 0;

  const breakdown = {
    targetEase: 0,
    stability: 0,
    firstDartPriority: 0,
    sameTarget: 0,
    continuation: 0,
    finishPreference: 0,
    bullBonus: 0,
    singleBullBonus: 0,
    singleBonus: 0,
    doubleBonus: 0,
    tripleBonus: 0,
    goodRemainingBonus: 0,
    lengthBonus: 0
  };

  for (let i = 0; i < route.length; i++) {
    const dart = route[i];
    const dartsLeft = 3 - i;

    const targetEase = getTargetEase(dart) * 0.9;
    score += targetEase;
    breakdown.targetEase += targetEase;

    const stability =
      getStabilityScore(
        remaining,
        dart,
        dartsLeft,
        bullMode,
        outMode,
        darts,
        cache,
        stabilityCache
      ) * 0.75;

    score += stability;
    breakdown.stability += stability;

    if (i === 0) {
      const firstDartPriority = getFirstDartPriority(dart) * 1.5;
      score += firstDartPriority;
      breakdown.firstDartPriority += firstDartPriority;

      const remainingAfterFirst = remaining - dart.score;
      const goodRemaining = goodRemainingBonus[remainingAfterFirst] || 0;
      score += goodRemaining;
      breakdown.goodRemainingBonus += goodRemaining;
    }

    const sameTarget = getSameTargetBonus(route, i);
    score += sameTarget;
    breakdown.sameTarget += sameTarget;

    if (i === route.length - 1) {
      let finishPreference;
      if (dart.type === "double") {
        finishPreference = getFinishPreference(dart, outMode) * 0.6;
      } else {
        finishPreference = getFinishPreference(dart, outMode) * 0.25;
      }

      score += finishPreference;
      breakdown.finishPreference += finishPreference;
    } else {
      const nextRemaining = remaining - dart.score;

      const continuation =
        getBestContinuationQuality(
          nextRemaining,
          dartsLeft - 1,
          bullMode,
          outMode,
          darts,
          cache
        ) * 0.18;

      score += continuation;
      breakdown.continuation += continuation;
    }

    if (dart.type === "bull") {
      score += 18;
      breakdown.bullBonus += 18;
    }

    if (dart.type === "singleBull") {
      score += 8;
      breakdown.singleBullBonus += 8;
    }

    if (dart.type === "single") {
      if (route.length === 3) {
        if (i === 0) {
          score += 60;
          breakdown.singleBonus += 60;
        } else if (i === 1) {
          score += 75;
          breakdown.singleBonus += 75;
        }
      } else if (route.length === 2) {
        if (i === 0) {
          score += 250;
          breakdown.singleBonus += 250;
        }
      }
    }

    if (dart.type === "double") {
      if (i < route.length - 1) {
        score -= 80;
        breakdown.doubleBonus -= 80;
      }
    }

    if (dart.type === "triple" && route.length === 3) {
      if (bullMode === "fat") {
        if (i === 0) {
          score -= 50;
          breakdown.tripleBonus -= 50;
        } else if (i === 1) {
          score -= 40;
          breakdown.tripleBonus -= 40;
        }
      } else {
        if (i === 0) {
          score -= 20;
          breakdown.tripleBonus -= 20;
        } else if (i === 1) {
          score -= 30;
          breakdown.tripleBonus -= 30;
        }
      }
    }

    remaining -= dart.score;
  }

  if (route.length === 1) {
    score += 1000;
    breakdown.lengthBonus += 1000;
  } else if (route.length === 2) {
    score += 300;
    breakdown.lengthBonus += 300;
  }

  return {
    score,
    breakdown
  };
}

function findFinishes(startScore, bullMode, outMode) {
  const darts = createDarts(bullMode);
  const routes = [];
  const qualityCache = new Map();
  const stabilityCache = new Map();

  function search(remaining, route) {
    if (route.length >= 3) {
      return;
    }

    for (const dart of darts) {
      const next = remaining - dart.score;

      if (next < 0) {
        continue;
      }

      if (next === 0) {
        if (isValidFinish(dart, outMode)) {
          routes.push([...route, dart]);
        }

        continue;
      }

      if (
        route.length < 2 &&
        canContinueAfterDart(next, outMode)
      ) {
        search(next, [...route, dart]);
      }
    }
  }

  search(startScore, []);

  const unique = new Map();

  for (const route of routes) {
    const key = route.map(dart => dart.name).join(" → ");

    if (!unique.has(key)) {
      unique.set(key, route);
    }
  }

  const scoredRoutes = [...unique.values()].map(route => {
    const result = scoreRoute(
      route,
      startScore,
      bullMode,
      outMode,
      darts,
      qualityCache,
      stabilityCache
    );

    return {
      route,
      score: result.score,
      breakdown: result.breakdown
    };
  });

  scoredRoutes.sort((a, b) => {
    if (a.score !== b.score) {
      return b.score - a.score;
    }

    if (a.route.length !== b.route.length) {
      return a.route.length - b.route.length;
    }

    return (
      b.route[b.route.length - 1].score -
      a.route[a.route.length - 1].score
    );
  });

  const selected = scoredRoutes.slice(0, 5);

  console.log(`\n[Finish] ${startScore} / ${bullMode} / ${outMode}`);

  selected.forEach((item, index) => {
    const b = item.breakdown;

    console.log(
      `${index + 1}. ${formatRoute(item.route)}`
    );

    console.log(
      `  total=${item.score.toFixed(2)}`,
      `targetEase=${b.targetEase.toFixed(2)}`,
      `stability=${b.stability.toFixed(2)}`,
      `firstDart=${b.firstDartPriority.toFixed(2)}`,
      `sameTarget=${b.sameTarget.toFixed(2)}`,
      `continuation=${b.continuation.toFixed(2)}`,
      `finish=${b.finishPreference.toFixed(2)}`,
      `bull=${b.bullBonus.toFixed(2)}`,
      `singleBull=${b.singleBullBonus.toFixed(2)}`,
      `single=${b.singleBonus.toFixed(2)}`,
      `double=${b.doubleBonus.toFixed(2)}`,
      `triple=${b.tripleBonus.toFixed(2)}`,
      `goodRemaining=${b.goodRemainingBonus.toFixed(2)}`,
      `length=${b.lengthBonus.toFixed(2)}`
    );
  });

  return selected.map(item => item.route);
}

function formatRoute(route) {
  return route
    .map(dart => `\`${dart.name}\``)
    .join(" → ");
}

function getBullLabel(mode) {
  return mode === "fat" ? "ファットブル" : "セパレートブル";
}

function getOutLabel(mode) {
  if (mode === "master") {
    return "マスターアウト";
  }

  if (mode === "double") {
    return "ダブルアウト";
  }

  return "オープンアウト";
}

// 残り点数に応じて、色を滑らかに変化させる(HSLで補間)
// 低い点数: 青 → 60〜90: 紫 → 100: オレンジ → 170: 黄色 → 180: 金色
const scoreColorStops = [
  [2, 0x42a5f6],
  [30, 0x1f88e4],
  [60, 0x1665c1],
  [75, 0x5e34b0],
  [90, 0x45289f],
  [100, 0xe65100],
  [120, 0xf67c01],
  [150, 0xffa52a],
  [170, 0xfcec3f],
  [180, 0xb9860a]
];

function hexToHsl(hex) {
  const r = ((hex >> 16) & 255) / 255;
  const g = ((hex >> 8) & 255) / 255;
  const b = (hex & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;

  if (d === 0) {
    return [0, 0, l];
  }

  const s = d / (1 - Math.abs(2 * l - 1));
  let h;

  if (max === r) {
    h = ((g - b) / d) % 6;
  } else if (max === g) {
    h = (b - r) / d + 2;
  } else {
    h = (r - g) / d + 4;
  }

  return [(h * 60 + 360) % 360, s, l];
}

function hslToHex(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;

  if (h < 60) {
    [r, g, b] = [c, x, 0];
  } else if (h < 120) {
    [r, g, b] = [x, c, 0];
  } else if (h < 180) {
    [r, g, b] = [0, c, x];
  } else if (h < 240) {
    [r, g, b] = [0, x, c];
  } else if (h < 300) {
    [r, g, b] = [x, 0, c];
  } else {
    [r, g, b] = [c, 0, x];
  }

  const to255 = value => Math.round((value + m) * 255);

  return (to255(r) << 16) | (to255(g) << 8) | to255(b);
}

function getScoreColor(score) {
  const first = scoreColorStops[0];
  const last = scoreColorStops[scoreColorStops.length - 1];

  if (score <= first[0]) {
    return first[1];
  }

  if (score >= last[0]) {
    return last[1];
  }

  for (let i = 0; i < scoreColorStops.length - 1; i++) {
    const [fromScore, fromColor] = scoreColorStops[i];
    const [toScore, toColor] = scoreColorStops[i + 1];

    if (score > toScore) {
      continue;
    }

    const t = (score - fromScore) / (toScore - fromScore);
    const [h1, s1, l1] = hexToHsl(fromColor);
    const [h2, s2, l2] = hexToHsl(toColor);

    // 色相は短い方向に回す(紫 → オレンジは赤を経由する)
    let dh = h2 - h1;

    if (dh > 180) {
      dh -= 360;
    } else if (dh < -180) {
      dh += 360;
    }

    const h = (h1 + dh * t + 360) % 360;

    return hslToHex(h, s1 + (s2 - s1) * t, l1 + (l2 - l1) * t);
  }

  return last[1];
}

const finish = new SlashCommandBuilder()
  .setName("finish")
  .setDescription("ダーツのフィニッシュアレンジを表示します")
  .addIntegerOption(option =>
    option
      .setName("score")
      .setDescription("残り点数")
      .setRequired(true)
      .setMinValue(1)
      .setMaxValue(180)
  )
  .addStringOption(option =>
    option
      .setName("bull")
      .setDescription("ブルオプション")
      .setRequired(true)
      .addChoices(
        {
          name: "ファットブル",
          value: "fat"
        },
        {
          name: "セパレートブル",
          value: "separate"
        }
      )
  )
  .addStringOption(option =>
    option
      .setName("out")
      .setDescription("アウトオプション")
      .setRequired(true)
      .addChoices(
        {
          name: "マスターアウト",
          value: "master"
        },
        {
          name: "ダブルアウト",
          value: "double"
        },
        {
          name: "オープンアウト",
          value: "open"
        }
      )
  )
  .setIntegrationTypes(
    ApplicationIntegrationType.GuildInstall,
    ApplicationIntegrationType.UserInstall
  )
  .setContexts(
    InteractionContextType.Guild,
    InteractionContextType.BotDM,
    InteractionContextType.PrivateChannel
  );

const dice = new SlashCommandBuilder()
  .setName("dice")
  .setDescription("サイコロを振ります")
  .addStringOption(option =>
    option
      .setName("dice")
      .setDescription("サイコロの種類(例: 1d6, 1d100, dd60)")
      .setRequired(true)
  )
  .setIntegrationTypes(
    ApplicationIntegrationType.GuildInstall,
    ApplicationIntegrationType.UserInstall
  )
  .setContexts(
    InteractionContextType.Guild,
    InteractionContextType.BotDM,
    InteractionContextType.PrivateChannel
  );

const help = new SlashCommandBuilder()
  .setName("help")
  .setDescription("コマンド一覧を表示します")
  .setIntegrationTypes(
    ApplicationIntegrationType.GuildInstall,
    ApplicationIntegrationType.UserInstall
  )
  .setContexts(
    InteractionContextType.Guild,
    InteractionContextType.BotDM,
    InteractionContextType.PrivateChannel
  );

const ping = new SlashCommandBuilder()
  .setName("ping")
  .setDescription("botの応答速度を計測します")
  .setIntegrationTypes(
    ApplicationIntegrationType.GuildInstall,
    ApplicationIntegrationType.UserInstall
  )
  .setContexts(
    InteractionContextType.Guild,
    InteractionContextType.BotDM,
    InteractionContextType.PrivateChannel
  );

const stream = new SlashCommandBuilder()
  .setName("stream")
  .setDescription("指定したURLをDiscord Activityで表示します")
  .addStringOption(option =>
    option
      .setName("url")
      .setDescription("表示するWebサイトのURL")
      .setRequired(true)
      .setMaxLength(2048)
  )
  .setIntegrationTypes(
    ApplicationIntegrationType.GuildInstall
  )
  .setContexts(
    InteractionContextType.Guild
  );

const handicapGames = ["301", "501", "701", "901", "1101", "1501", "cricket"];

const singlesRatings = ["1人目のレーティング", "2人目のレーティング"];
const doublesRatings = [
  "チーム1の1人目のレーティング",
  "チーム1の2人目のレーティング",
  "チーム2の1人目のレーティング",
  "チーム2の2人目のレーティング"
];
 
function addHandicapOptions(subcommand, ratingDescriptions) {
  subcommand.addStringOption(option =>
    option
      .setName("game")
      .setDescription("ゲームの種類")
      .setRequired(true)
      .addChoices(
        ...handicapGames.map(game => ({ name: game, value: game }))
      )
  );
 
  ratingDescriptions.forEach((description, i) => {
    subcommand.addNumberOption(option =>
      option
        .setName(`rating${i + 1}`)
        .setDescription(description)
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(19)
    );
  });
 
  return subcommand;
}

const dl1handicap = new SlashCommandBuilder()
  .setName("dl1handicap")
  .setDescription("DARTSLIVE のオートハンディキャップを計算します")
  .addSubcommand(subcommand =>
    addHandicapOptions(
      subcommand.setName("singles").setDescription("シングルス"),
      singlesRatings
    )
  )
  .addSubcommand(subcommand =>
    addHandicapOptions(
      subcommand.setName("doubles").setDescription("ダブルス"),
      doublesRatings
    )
  )
  .setIntegrationTypes(
    ApplicationIntegrationType.GuildInstall,
    ApplicationIntegrationType.UserInstall
  )
  .setContexts(
    InteractionContextType.Guild,
    InteractionContextType.BotDM,
    InteractionContextType.PrivateChannel
  );

const dl2handicap = new SlashCommandBuilder()
  .setName("dl2handicap")
  .setDescription("DARTSLIVE2 のオートハンディキャップを計算します")
  .addSubcommand(subcommand =>
    addHandicapOptions(
      subcommand.setName("singles").setDescription("シングルス"),
      singlesRatings
    )
  )
  .addSubcommand(subcommand =>
    addHandicapOptions(
      subcommand.setName("doubles").setDescription("ダブルス"),
      doublesRatings
    )
  )
  .setIntegrationTypes(
    ApplicationIntegrationType.GuildInstall,
    ApplicationIntegrationType.UserInstall
  )
  .setContexts(
    InteractionContextType.Guild,
    InteractionContextType.BotDM,
    InteractionContextType.PrivateChannel
  );

const rest = new REST({ version: "10" }).setToken(TOKEN);

process.on("unhandledRejection", error => {
  console.error("unhandledRejection:", error);
});
client.on("error", error => console.error("client error:", error));

async function registerCommands() {
  const route = GUILD_ID
    ? Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID)
    : Routes.applicationCommands(CLIENT_ID);

  const existingCommands = await rest.get(route);
  const entryPoint = existingCommands.find(command => command.type === 4);

  const body = [
    help.toJSON(),
    finish.toJSON(),
    dice.toJSON(),
    ping.toJSON()/*,
    stream.toJSON()*/
  ];

  if (entryPoint) {
    body.push(entryPoint);
  }

  await rest.put(route, { body });

  console.log(
    GUILD_ID
      ? "ギルドコマンドを登録しました。"
      : "グローバルコマンドを登録しました。"
  );
}

client.once("clientReady", () => {
  console.log(
    `ログインしました。username=${client.user.username}, globalName=${client.user.globalName}, displayName=${client.user.displayName}`
  );
});

client.on("interactionCreate", async interaction => {
  if (!interaction.isChatInputCommand()) {
    return;
  }
  
  if (interaction.commandName === "finish") {
    await interaction.deferReply();

    const score = interaction.options.getInteger("score", true);
    const bullMode =
      interaction.options.getString("bull") || "fat";
    const outMode =
      interaction.options.getString("out") || "double";

    const routes = findFinishes(
      score,
      bullMode,
      outMode
    );
    
    const color = routes.length === 0 ? null : getScoreColor(score);

    const embed = new EmbedBuilder()
      .setColor(color)
      .setTitle(`🎯 ${score} フィニッシュ`)
      .addFields({
        name: "ゲームオプション",
        value: `${getBullLabel(bullMode)} / ${getOutLabel(outMode)}`,
        inline: false
      });

    if (routes.length === 0) {
      embed.addFields({
        name: "フィニッシュ不可",
        value: "この条件でのフィニッシュはありません。"
      });
    } else {
      embed.addFields({
        name: "おすすめ",
        value: `1. ${formatRoute(routes[0])}`
      });
      if (routes.length > 1) {
        embed.addFields({
          name: "他の候補",
          value: routes
            .slice(1, 5)
            .map(
              (route, index) =>
                `${index + 2}. ${formatRoute(route)}`
            )
            .join("\n")
        });
      }
    }

    await interaction.editReply({
      embeds: [embed]
    });
} else if (interaction.commandName === "stream") {
    console.log(
      "[Stream] interaction受信:",
      Date.now() - interaction.createdTimestamp,
      "ms"
    );

    if (!interaction.guildId || !interaction.channelId) {
      await interaction.reply({
        content: "サーバーのチャンネル内で実行してください。",
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const input = interaction.options.getString("url", true).trim();

    let target;

    try {
      target = new URL(input);
    } catch {
      await interaction.reply({
        content: "URLの形式が正しくありません。",
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    if (
      target.protocol !== "https:" ||
      target.username ||
      target.password
    ) {
      await interaction.reply({
        content: "HTTPS形式のURLを指定してください。",
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    try {
      await pool.query(
        `INSERT INTO stream_targets
          (channel_id, url, updated_by, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (channel_id)
         DO UPDATE SET
          url = EXCLUDED.url,
          updated_by = EXCLUDED.updated_by,
          updated_at = NOW()`,
        [
          interaction.channelId,
          target.toString(),
          interaction.user.id
        ]
      );

      console.log("[Stream] URL保存成功:", interaction.channelId);
    } catch (error) {
      console.error("[Stream] URL保存失敗:", error);

      await interaction.reply({
        content: "URLの保存に失敗しました。",
        flags: MessageFlags.Ephemeral
      }).catch(() => {});

      return;
    }

    console.log(
      "[Stream] Activity応答開始:",
      Date.now() - interaction.createdTimestamp,
      "ms"
    );

    try {
      const response = await fetch(
        `https://discord.com/api/v10/interactions/${interaction.id}/${interaction.token}/callback`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            type: 12
          }),
          signal: AbortSignal.timeout(2000)
        }
      );

      if (!response.ok) {
        throw new Error(
          `Activity起動失敗: ${response.status} ${await response.text()}`
        );
      }

      console.log("[Stream] Activity起動応答成功");
    } catch (error) {
      console.error("[Stream] Activity起動エラー:", error);

      await interaction.reply({
        content: "Activityの起動に失敗しました。",
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }

    return;
  } else if (interaction.commandName === "dice") {
    const diceType = interaction.options.getString("dice", true).trim();
    const ddMatch = diceType.match(/^dd(\d+)$/i);
    
    if (ddMatch) {
      const target = Number(ddMatch[1]);
    
      if (target < 1 || target > 100) {
        await interaction.reply({
          content: "ddの目標値は1〜100にしてください",
          flags: MessageFlags.Ephemeral
        });
        return;
      }
    
      const roll = Math.floor(Math.random() * 100) + 1;
      const success = roll <= target;
    
      const embed = new EmbedBuilder()
        .setColor(success ? 0x00ff00 : 0xff0000)
        .setTitle(diceType)
        .addFields({
          name: "結果",
          value: `${roll}（${success ? "成功" : "失敗"}）`,
          inline: true
        });
    
      await interaction.reply({ embeds: [embed] });
      return;
    }
    
    const tokens = diceType.match(/\d*d\d+|\d+|[+\-*]/gi);
    
    if (
      !tokens ||
      tokens.join("").toLowerCase() !== diceType.replace(/\s/g, "").toLowerCase()
    ) {
      await interaction.reply({
        content: "diceの値が不正です",
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    
    const rolls = [];
    const terms = [];
    const rollTexts = [];
    let diceCount = 0;
    
    for (const token of tokens) {
      const match = token.match(/^(\d*)d(\d+)$/i);
    
      if (match) {
        const count = match[1] === "" ? 1 : Number(match[1]);
        const sides = Number(match[2]);
    
        if (count < 1 || count > 10000) {
          await interaction.reply({
            content: "diceの個数は1〜10000個にしてください",
            flags: MessageFlags.Ephemeral
          });
          return;
        }
    
        if (sides < 1 || sides > 1000000) {
          await interaction.reply({
            content: "diceの面数は1〜1000000にしてください",
            flags: MessageFlags.Ephemeral
          });
          return;
        }
    
        diceCount += count;
    
        if (diceCount > 10000) {
          await interaction.reply({
            content: "合計のdiceの個数は10000個までにしてください",
            flags: MessageFlags.Ephemeral
          });
          return;
        }
    
        const result = [];
    
        for (let i = 0; i < count; i++) {
          result.push(Math.floor(Math.random() * sides) + 1);
        }
    
        rolls.push(result);
        terms.push(result.reduce((sum, value) => sum + value, 0));
        rollTexts.push(`${result.join(", ")}`);
      } else if (/^\d+$/.test(token)) {
        terms.push(Number(token));
      }
    }
    
    const expressionParts = [];
    let termIndex = 0;
    
    for (const token of tokens) {
      if (/^[+\-*]$/.test(token)) {
        expressionParts.push(token);
      } else {
        expressionParts.push(String(terms[termIndex++]));
      }
    }
    
    const expression = expressionParts.join("");
    
    if (
      /[+\-*]{2,}/.test(expression) ||
      /^[+*]/.test(expression) ||
      /[+\-*]$/.test(expression)
    ) {
      await interaction.reply({
        content: "diceの式が不正です",
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    
    const values = [];
    const operators = [];
    let number = "";
    
    for (const char of expression) {
      if (/[0-9]/.test(char)) {
        number += char;
      } else if (char === "+" || char === "-" || char === "*") {
        if (number === "") {
          await interaction.reply({
            content: "diceの式が不正です",
            flags: MessageFlags.Ephemeral
          });
          return;
        }
    
        values.push(Number(number));
        number = "";
        operators.push(char);
      } else {
        await interaction.reply({
          content: "diceの式が不正です",
          flags: MessageFlags.Ephemeral
        });
        return;
      }
    }
    
    if (number === "") {
      await interaction.reply({
        content: "diceの式が不正です",
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    
    values.push(Number(number));
    
    for (let i = 0; i < operators.length;) {
      if (operators[i] === "*") {
        values[i] *= values[i + 1];
        values.splice(i + 1, 1);
        operators.splice(i, 1);
      } else {
        i++;
      }
    }
    
    let total = values[0];
    
    for (let i = 0; i < operators.length; i++) {
      if (operators[i] === "+") {
        total += values[i + 1];
      } else {
        total -= values[i + 1];
      }
    }
    if (!Number.isFinite(total)) {
      await interaction.reply({
        content: "計算結果が不正です",
        flags: MessageFlags.Ephemeral
      });
      return;
    }
    
    const rollText = rollTexts.join("\n");
    
    const embed = new EmbedBuilder()
      .setColor(0x00ff00)
      .setTitle(diceType)
      .addFields({
        name: "結果",
        value: diceCount === 1 ? String(total) : rollText,
        inline: true
      });
    
    if (diceCount > 1) {
      embed.addFields({
        name: "合計",
        value: String(total),
        inline: true
      });
    }
    
    await interaction.reply({
      embeds: [embed]
    });
/*} else if (
    interaction.commandName === "dl1handicap" ||
    interaction.commandName === "dl2handicap"
  ) {
    const mode =
      interaction.commandName === "dl2handicap"
        ? "dartslive2"
        : `dartslive-${interaction.options.getSubcommand()}`;
    const game = interaction.options.getString("game", true);
    const isDoubles = mode === "dartslive-doubles";
    const ratings = Array.from(
      { length: isDoubles ? 4 : 2 },
      (_, i) => interaction.options.getNumber(`rating${i + 1}`, true)
    );
 
    const result = calculateHandicap(
      mode,
      game,
      isDoubles ? [ratings[0], ratings[1]] : ratings[0],
      isDoubles ? [ratings[2], ratings[3]] : ratings[1]
    );
 
    if (!result.ok) {
      await interaction.reply({
        content: result.reason,
        flags: MessageFlags.Ephemeral
      });
      return;
    }
 
    // ダブルスは「チーム1 / チーム2」、それ以外は「1人目 / 2人目」と表示する
    const label = n => (mode === "dartslive-doubles" ? `チーム${n}` : `${n}人目`);
 
    const lowerText =
      result.lowerSide === 0
        ? "ハンデなし"
        : `${label(result.lowerSide)}(レーティングが低い側)`;
 
    const ratingLines = isDoubles
      ? [
          `${label(1)}: ${ratings[0]} + ${ratings[1]} = ${result.total1}`,
          `${label(2)}: ${ratings[2]} + ${ratings[3]} = ${result.total2}`
        ]
      : [
          `${label(1)}: ${ratings[0]}`,
          `${label(2)}: ${ratings[1]}`
        ];
    const ratingText =
      `${ratingLines.join("\n")}\n` +
      `差: ${result.diff.toFixed(2)}(ハンデの判定に使う差: ${result.steps})`;
      
 
    const embed = new EmbedBuilder()
      .setColor(0x2e7d32)
      .setTitle(`ハンデ ${result.handicap}${result.unit}`)
      .addFields(
        {
          name: "ゲームオプション",
          value: `${MODE_LABELS[mode]} / ${game}`,
          inline: false
        },
        {
          name: "レーティング",
          value: ratingText,
          inline: false
        },
        {
          name: "ハンデの対象",
          value: lowerText,
          inline: false
        },
        {
          name: "開始点",
          value: `${label(1)}: ${result.start1} / ${label(2)}: ${result.start2}`,
          inline: false
        }
      );
 
    if (result.note) {
      embed.setFooter({ text: result.note });
    }
 
    await interaction.reply({
      embeds: [embed]
    });*/
  } else if (interaction.commandName === "help") {
    const embed = new EmbedBuilder()
      .setColor(0x00aaff)
      .setTitle("ヘルプ")
      .addFields({
        name: "コマンド一覧",
        value: "\`/finish\` ダーツの残り2〜180点のフィニッシュを最大5つ表示します。\n\`/dice\` サイコロを振ります。\n\`/ping\` botの応答速度を計測します。\n\`/help\` コマンド一覧を表示します。",
        inline: false
      });

    await interaction.reply({
      embeds: [embed]
    });
  } else if (interaction.commandName === "ping") {
    const websocketPing = client.ws.ping;

    await interaction.reply({
      content: `Pong!(${websocketPing}ms)\n-# ぽっぽ v${version}`
    });
  } else {
    return;
  }
});

client.on("messageCreate", async message => {
  if (message.author.bot) return;

  if ((message.content.includes("ぽっぽ") || message.content.includes("鳩")) && message.content.includes("うゆゆ")) {
    console.log("ぽっぽ&うゆゆ検出");
    const content = message.content;
    
    const poppoIdx = Math.min(
      ...[content.indexOf("ぽっぽ"), content.indexOf("鳩")].filter((i) => i !== -1)
    );
    const uyuyuIdx = content.indexOf("うゆゆ");
  
    const items = [
      { index: poppoIdx, text: "ぽっぽ", emoji: "<:pigeon_af:1557656470420594770>" },
      { index: uyuyuIdx, text: "うゆゆ", emoji: "<:uyuyu:1557651030966149180>" },
    ].sort((a, b) => a.index - b.index);

    const reactions = items.map((i) => message.react(i.emoji));
    await Promise.all(reactions);
  
    await message.reply(
      items.map((i) => i.text).join("") + items.map((i) => i.emoji).join("")
    );
  } else {
    if (message.content.includes("ぽっぽ") || message.content.includes("鳩")) {
      console.log("ぽっぽ検出");
      await message.react("<:pigeon_af:1557656470420594770>");
      await message.reply("ぽっぽ<:pigeon_af:1557656470420594770>");
    }
    if (message.content.includes("うゆゆ")) {
      console.log("うゆゆ検出");
      await message.react("<:uyuyu:1557651030966149180>");
      await message.reply("うゆゆ<:uyuyu:1557651030966149180>");
    }
  }
  const cont = message.content
    .normalize("NFKC")
    .replace(/<a?:\w+:\d+>/g, "")
    .replace(/<@!?\d+>/g, "")
    .replace(/<@&\d+>/g, "")
    .replace(/<#\d+>/g, "")
    .replace(/<t:\d+(?::[tTdDfFR])?>/g, "")
    .replace(/https?:\/\/[^\s<>"']+/gi, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\p{Emoji_Modifier}/gu, "")
    .replace(/\uFE0F|\uFE0E|\u200D/g, "");
  if(/3[^\d]*3[^\d]*4/.test(cont) || /[\s\S]*阪神[\s\S]*/.test(cont)) {
    console.log("阪神検出");
    await message.react("<:hanshin_1:1577534808114987119>");
    await message.react("<:hanshin_2:1577534810157482095>");
    await message.reply("な阪関無")
  }
});

async function start() {
  /*if (!DATABASE_URL) {
    throw new Error("DATABASE_URLを設定してください。");
  }

    console.log("[DB] Neonへの接続を確認しています...");

  let client;

  try {
    client = await pool.connect();
    console.log("[DB] PostgreSQL接続が確立しました。");

    const result = await client.query("SELECT NOW()");
    console.log("[DB] SQL実行に成功しました。", result.rows[0]);

    client.release();
    client = null;
  } catch (error) {
    if (client) {
      client.release(error);
      client = null;
    }

    console.error("[DB] 接続確認に失敗しました。");
    console.error("[DB] name:", error.name);
    console.error("[DB] code:", error.code);
    console.error("[DB] cause:", error.cause);
    console.error("[DB] error:", error);
    throw error;
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS stream_targets (
      channel_id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);*/

  await registerCommands();
  await client.login(TOKEN);
}

start().catch(error => {
  console.error(error);
  process.exit(1);
});

// Rights and Content-ID protection rules shared by Autopilot scheduling and queue guards.
// Mirrors engine/finder.py so OTT originals, broadcast clips, and studio/label uploads are blocked
// at discovery, generation, scheduling, and pre-publish queue checks.

const OTT_BRANDS = [
  'netflix(?:\\s+india)?',
  'amazon\\s+prime(?:\\s+video)?',
  'prime\\s+video(?:\\s+india)?',
  'amazon\\s+minitv',
  'minitv',
  'disney\\+?\\s*hotstar',
  'jiohotstar',
  'hotstar',
  'jiocinema',
  'jiotv',
  'sonyliv',
  'sony\\s+liv',
  'zee5',
  'mx\\s*player',
  'voot',
  'altbalaji',
  'lionsgate\\s+play',
  'apple\\s+tv\\+?',
  'hbo(?:\\s+max)?',
  'comedy\\s+central',
  'paramount\\+?',
  'hulu',
  'peacock',
  'showtime',
  'eros\\s+now',
  'hoichoi',
  'sun\\s+nxt',
  'discovery\\+?',
  'mubi'
].join('|');

const STUDIO_NETWORKS = [
  'the\\s+great\\s+indian\\s+kapil\\s+show',
  'kapil\\s+sharma\\s+show',
  'comedy\\s+nights\\s+with\\s+kapil',
  'comedy\\s+circus',
  'laughter\\s+chefs',
  'comicstaan',
  'star\\s+plus',
  'star\\s+bharat',
  'colors\\s+tv',
  'colors\\s+cineplex',
  'set\\s+india',
  'sony\\s+tv',
  'sony\\s+sab',
  'sab\\s+tv',
  'zee\\s+tv',
  'dangal\\s+tv',
  'viacom18',
  't-series',
  'yrf',
  'yash\\s+raj',
  'dharma\\s+productions?',
  'sony\\s+music',
  'zee\\s+music',
  'saregama',
  'tips\\s+music',
  'universal\\s+music',
  'warner\\s+music',
  'shemaroo',
  'red\\s+chillies',
  'balaji\\s+telefilms',
  'excel\\s+entertainment',
  'maddock\\s+films',
  'official\\s+trailer',
  'official\\s+teaser',
  'full\\s+movie',
  'behind\\s+the\\s+scenes?',
  'making\\s+of'
].join('|');

const OTT_PROMO_PATTERN = `(?:only|streaming(?:\\s+now)?|now\\s+streaming|exclusively|watch(?:\\s+the)?(?:\\s+full)?(?:\\s+(?:special|show|series|movie|episode))?|available|out\\s+now)\\s+on\\s+(?:${OTT_BRANDS}|prime|amazon)`;

const OTT_STUDIO_RE = new RegExp(`\\b(?:${OTT_PROMO_PATTERN}|${OTT_BRANDS}|${STUDIO_NETWORKS})\\b`, 'i');

const OTT_DESCRIPTION_RE = new RegExp(
  `(?:\\b(?:${OTT_PROMO_PATTERN})\\b` +
  `|\\b(?:netflix\\.com|primevideo\\.com|hotstar\\.com|jiocinema\\.com|sonyliv\\.com|zee5\\.com|tv\\.apple\\.com|mxplayer\\.in|voot\\.com|lionsgateplay\\.com)\\b` +
  `|(?:©|copyright)\\s*(?:\\d{4}\\s*)?(?:${OTT_BRANDS}|${STUDIO_NETWORKS})\\b)`,
  'i'
);

/**
 * Return the matched OTT/studio indicator if this source is high-risk for YouTube Content ID blocks,
 * or an empty string if no protected OTT/studio ownership signal is found.
 * Ignores generic SEO tags because independent creators routinely tag keywords like "comedy central".
 */
function protectedSourceReason({ title = '', sourceTitle = '', channel = '', creator = '', description = '' } = {}) {
  const primary = [sourceTitle, title, channel, creator].filter(Boolean).join(' ');
  const primaryMatch = OTT_STUDIO_RE.exec(primary);
  if (primaryMatch) return primaryMatch[0].trim();
  const descMatch = OTT_DESCRIPTION_RE.exec(String(description || ''));
  if (descMatch) return descMatch[0].trim();
  return '';
}

function isProtectedSource(source) {
  return Boolean(protectedSourceReason(source));
}

module.exports = { OTT_STUDIO_RE, OTT_DESCRIPTION_RE, protectedSourceReason, isProtectedSource };

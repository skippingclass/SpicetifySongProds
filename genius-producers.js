// NAME: Genius Producers
// AUTHOR: skippingclass
// DESCRIPTION: Shows track producers in the Spotify player using the Genius API
// VERSION: 1.2.0

(function GeniusProducersModule(root) {
    const PRODUCER_EL_ID = "genius-producer-info";
    const STYLE_EL_ID = "genius-producers-styles";

    const PLAYBAR_SELECTORS = [
        '[data-testid="now-playing-bar"]',
        '.main-nowPlayingBar-container',
        'footer[data-testid="now-playing-bar"]',
        '.Root__now-playing-bar'
    ];

    const LEGACY_TITLE_SELECTORS = [
        '.main-trackInfo-name',
        '[data-testid="context-item-info-title"]',
        '[data-testid="nowplaying-track-link"]'
    ];

    // --- STRING NORMALIZATION & MATCHING (PURE CORE) ---
    function cleanInvisibleChars(str) {
        if (!str) return "";
        return String(str)
            .replace(/[\u200B-\u200D\uFEFF]/g, "")
            .replace(/\s+/g, " ")
            .trim();
    }

    function levenshtein(a, b) {
        if (a.length === 0) return b.length;
        if (b.length === 0) return a.length;
        const matrix = [];
        for (let i = 0; i <= b.length; i++) { matrix[i] = [i]; }
        for (let j = 0; j <= a.length; j++) { matrix[0][j] = j; }
        for (let i = 1; i <= b.length; i++) {
            for (let j = 1; j <= a.length; j++) {
                if (b.charAt(i - 1) === a.charAt(j - 1)) {
                    matrix[i][j] = matrix[i - 1][j - 1];
                } else {
                    matrix[i][j] = Math.min(
                        matrix[i - 1][j - 1] + 1,
                        matrix[i][j - 1] + 1,
                        matrix[i - 1][j] + 1
                    );
                }
            }
        }
        return matrix[b.length][a.length];
    }

    function normalizeString(str) {
        if (!str) return "";
        // Strip zero-width chars, normalize Latin diacritics (é -> e, ü -> u, ñ -> n)
        // while preserving Cyrillic (й, ё), Ukrainian (і, ї, є), Asian scripts, etc.
        const cleaned = cleanInvisibleChars(str);
        const s = cleaned.replace(/[À-ž]/g, c => c.normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
        // Keep letters and numbers in any Unicode script (\p{L}, \p{N})
        return s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
    }

    function normalizeForCompare(str) {
        // Treat Russian ё and е as equivalent during matching
        return normalizeString(str).replace(/ё/g, "е");
    }

    function escapeRegExp(str) {
        return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    function hasWholeWord(haystack, needle) {
        if (!haystack || !needle) return false;
        const re = new RegExp(`(?:^|\\s)${escapeRegExp(needle)}(?:\\s|$)`);
        return re.test(haystack);
    }

    function cleanBrackets(str) {
        if (!str) return "";
        let s = cleanInvisibleChars(str);
        // Strip featuring tags inside brackets/parentheses
        s = s.replace(/[\(\[]\s*(?:feat\.?|ft\.?|with)\s+[^()\[\]]+[\)\]]/gi, "");
        // Strip remaster, live, acoustic, instrumental, edition tags without destroying legitimate titles
        s = s.replace(/[\(\[]\s*(?:(?:\d{4}\s+)?remaster(?:ed)?(?:\s*\d+)?|live|acoustic|instrumental|deluxe(?:\s*edition)?|bonus\s*track|anniversary(?:\s*edition)?|radio\s*edit|extended\s*mix|mono|stereo)[^()\[\]]*[\)\]]/gi, "");
        s = s.replace(/\s*-\s*(?:(?:\d{4}\s+)?remaster(?:ed)?(?:\s*\d+)?|live|acoustic|instrumental|deluxe|bonus|single\s*version|radio\s*edit).*$/gi, "");
        return s.replace(/\s+/g, " ").trim();
    }

    function parseSpotifyArtists(item) {
        const list = [];
        const addUnique = (name) => {
            const cleaned = cleanInvisibleChars(name);
            if (cleaned && !list.includes(cleaned)) {
                list.push(cleaned);
            }
        };

        if (item?.artists && Array.isArray(item.artists)) {
            for (const a of item.artists) {
                if (a?.name) addUnique(a.name);
            }
        }

        const meta = item?.metadata;
        if (meta) {
            // Check indexed Spotify metadata keys (artist_name, artist_name:1, artist_name:2, ...)
            if (meta.artist_name) {
                const parts = meta.artist_name.split(/[,;&]|\s+(?:feat\.?|ft\.?|with)\s+/i);
                for (const p of parts) {
                    addUnique(p);
                }
                // Also preserve full name if it legitimately contains & (e.g. "Above & Beyond")
                if (list.length === 0 || (meta.artist_name.includes("&") && !meta.artist_name.includes(","))) {
                    addUnique(meta.artist_name);
                }
            }
            for (let idx = 1; idx <= 10; idx++) {
                const extra = meta[`artist_name:${idx}`];
                if (!extra) break;
                addUnique(extra);
            }
        }

        return list.length > 0 ? list : [cleanInvisibleChars(meta?.artist_name || "")];
    }

    function isTitlePairMatch(a, b) {
        if (!a || !b) return false;
        if (a === b) return true;

        const minLen = Math.min(a.length, b.length);
        const maxLen = Math.max(a.length, b.length);
        const dist = levenshtein(a, b);

        // Strict threshold for very short titles (prevents "Go" matching "No")
        if (minLen <= 2) {
            return false;
        }
        if (minLen === 3) {
            return maxLen >= 4 && dist <= 1;
        }

        const threshold = Math.max(1, Math.floor(minLen * 0.25));
        if (dist <= threshold) return true;

        // Safe substring matching only for meaningful lengths & reasonable coverage or word boundaries
        const shorter = a.length <= b.length ? a : b;
        const longer = a.length <= b.length ? b : a;
        if (shorter.length >= 4 && longer.includes(shorter)) {
            if (shorter.length / longer.length >= 0.45 || hasWholeWord(longer, shorter)) {
                return true;
            }
        }

        return false;
    }

    function isArtistPairMatch(normCand, normSpot) {
        if (!normCand || !normSpot) return false;
        if (normCand === normSpot) return true;

        const minLen = Math.min(normCand.length, normSpot.length);
        const maxLen = Math.max(normCand.length, normSpot.length);
        const dist = levenshtein(normCand, normSpot);

        // Short artist names (e.g. "Ye", "NF", "X", "SZA"): avoid fuzzy false positives
        if (minLen <= 2) {
            return hasWholeWord(normCand, normSpot) || hasWholeWord(normSpot, normCand);
        }
        if (minLen === 3) {
            if (maxLen >= 4 && dist <= 1) return true;
            return hasWholeWord(normCand, normSpot) || hasWholeWord(normSpot, normCand);
        }

        const maxDist = Math.max(1, Math.floor(minLen * 0.3));
        if (dist <= maxDist) return true;

        const shorter = normCand.length <= normSpot.length ? normCand : normSpot;
        const longer = normCand.length <= normSpot.length ? normSpot : normCand;
        if (shorter.length >= 4 && longer.includes(shorter)) {
            return true;
        }

        return false;
    }

    function collectCandidateArtists(candidate) {
        const artists = [];
        const add = (name) => {
            const cleaned = cleanInvisibleChars(name);
            if (cleaned && !artists.includes(cleaned)) {
                artists.push(cleaned);
            }
        };

        if (candidate?.primary_artist?.name) add(candidate.primary_artist.name);
        if (Array.isArray(candidate?.primary_artists)) {
            for (const pa of candidate.primary_artists) {
                if (pa?.name) add(pa.name);
            }
        }
        if (Array.isArray(candidate?.featured_artists)) {
            for (const fa of candidate.featured_artists) {
                if (fa?.name) add(fa.name);
            }
        }
        if (typeof candidate?.artist_names === "string" && candidate.artist_names) {
            add(candidate.artist_names);
            const parts = candidate.artist_names.split(/[,;&]|\s+(?:feat\.?|ft\.?|with|x)\s+/i);
            for (const p of parts) add(p);
        }

        return artists;
    }

    function isGeniusTranslationArtist(candidate) {
        const primary = cleanInvisibleChars(candidate?.primary_artist?.name || "");
        return /^genius\b.*\b(translation|translations|romanization|romanizations|traduction|tradução|перевод)/i.test(primary);
    }

    function isMatchingResult(candidate, title, rawArtist, spotifyArtists = []) {
        if (!candidate || !candidate.title) return false;
        if (isGeniusTranslationArtist(candidate)) return false;

        const origNormTitle = normalizeForCompare(title);
        const cleanNormTitle = normalizeForCompare(cleanBrackets(title));
        const candNormTitle = normalizeForCompare(candidate.title);
        const candCleanNormTitle = normalizeForCompare(cleanBrackets(candidate.title));

        // 1. Title match
        const isTitleMatch =
            isTitlePairMatch(cleanNormTitle, candCleanNormTitle) ||
            isTitlePairMatch(cleanNormTitle, candNormTitle) ||
            isTitlePairMatch(origNormTitle, candNormTitle);

        if (!isTitleMatch) return false;

        // Remix guard: do not match original track to a remix (or vice versa)
        const titleHasRemix = /\bremix\b/i.test(title);
        const candHasRemix = /\bremix\b/i.test(candidate.title);
        if (titleHasRemix !== candHasRemix) return false;

        // 2. Artist match (supports multi-artist collabs, co-primary artists, and featured artists)
        const candidateArtists = collectCandidateArtists(candidate);
        const testArtists = (spotifyArtists && spotifyArtists.length > 0) ? spotifyArtists : [rawArtist];

        for (const candArt of candidateArtists) {
            const normCand = normalizeForCompare(candArt);
            for (const spotArt of testArtists) {
                const normSpot = normalizeForCompare(spotArt);
                if (isArtistPairMatch(normCand, normSpot)) {
                    return true;
                }
            }
        }

        return false;
    }

    const VERSION_PENALTY_RE = /\b(live|acoustic|demo|instrumental|karaoke|sped\s*up|slowed|chopped|reverb|translation|tradução|traduction|перевод|türkçe)\b/i;

    function scoreCandidate(candidate, title, rawArtist, spotifyArtists = []) {
        if (!isMatchingResult(candidate, title, rawArtist, spotifyArtists)) {
            return -Infinity;
        }

        let score = 0;
        const origNormTitle = normalizeForCompare(title);
        const cleanNormTitle = normalizeForCompare(cleanBrackets(title));
        const candNormTitle = normalizeForCompare(candidate.title);
        const candCleanNormTitle = normalizeForCompare(cleanBrackets(candidate.title));

        if (origNormTitle && origNormTitle === candNormTitle) score += 50;
        if (cleanNormTitle && cleanNormTitle === candCleanNormTitle) score += 35;

        const dist = Math.min(
            levenshtein(cleanNormTitle, candCleanNormTitle),
            levenshtein(origNormTitle, candNormTitle)
        );
        score += Math.max(0, 20 - dist * 4);

        const primarySpot = normalizeForCompare((spotifyArtists && spotifyArtists[0]) || rawArtist);
        const primaryCand = normalizeForCompare(candidate.primary_artist?.name || "");
        if (primarySpot && primaryCand) {
            if (primarySpot === primaryCand) score += 30;
            else if (isArtistPairMatch(primaryCand, primarySpot)) score += 18;
        }

        // Penalize alternate versions (live, acoustic, demo, slowed, translation, etc.)
        // when the Spotify title does NOT specify that version
        const candVersionMatch = candidate.title.match(VERSION_PENALTY_RE);
        if (candVersionMatch && !VERSION_PENALTY_RE.test(title)) {
            score -= 30;
        }

        return score;
    }

    function selectBestMatch(hits, title, rawArtist, spotifyArtists = []) {
        if (!Array.isArray(hits) || hits.length === 0) return null;

        let bestHit = null;
        let bestScore = -Infinity;

        for (let i = 0; i < hits.length; i++) {
            const candidate = hits[i]?.result;
            if (!candidate) continue;
            const score = scoreCandidate(candidate, title, rawArtist, spotifyArtists);
            if (score > bestScore) {
                bestScore = score;
                bestHit = candidate;
            }
        }

        return bestHit;
    }

    function extractProducers(song) {
        if (!song) return [];

        const producerList = [];
        const seenLower = new Set();

        const addProducer = (rawName) => {
            const name = cleanInvisibleChars(rawName);
            if (!name) return;
            const key = name.toLowerCase();
            if (!seenLower.has(key)) {
                seenLower.add(key);
                producerList.push(name);
            }
        };

        // Primary: producer_artists
        if (Array.isArray(song.producer_artists)) {
            for (const p of song.producer_artists) {
                if (p?.name) addProducer(p.name);
            }
        }

        // Fallback: custom_performances (prefer core producer credits over executive/vocal producers)
        if (producerList.length === 0 && Array.isArray(song.custom_performances)) {
            const coreEntries = [];
            const otherEntries = [];
            for (const cp of song.custom_performances) {
                const label = (cp?.label || "").toLowerCase();
                if (!/produc/i.test(label) || !Array.isArray(cp.artists)) continue;
                if (/\b(executive|vocal|video)\b/i.test(label)) {
                    otherEntries.push(cp);
                } else {
                    coreEntries.push(cp);
                }
            }
            const chosen = coreEntries.length > 0 ? coreEntries : otherEntries;
            for (const cp of chosen) {
                for (const a of cp.artists) {
                    if (a?.name) addProducer(a.name);
                }
            }
        }

        return producerList;
    }

    // --- DOM RESOLUTION & INJECTION (SUPPORTS SPOTIFY 1.3.8+ V2 & LEGACY) ---
    function findPlaybar(doc) {
        if (!doc) return null;
        for (const sel of PLAYBAR_SELECTORS) {
            const el = doc.querySelector(sel);
            if (el) return el;
        }
        return null;
    }

    function isInsideNowPlayingView(el) {
        if (!el || typeof el.closest !== "function") return false;
        return Boolean(
            el.closest('.NowPlayingView, [data-testid="NPV_Panel_OpenDiv"], .main-nowPlayingView-content')
        );
    }

    function resolveTrackInfoDOM(doc) {
        if (!doc) return null;
        const playbar = findPlaybar(doc);
        const scope = playbar || doc;

        // 1. Modern Spotify 1.3.8+ Now Playing Widget V2+ (stable data-testid hierarchy, no hashed class names)
        const widgetV2 =
            scope.querySelector('[data-testid="now-playing-widget-v2"]') ||
            doc.querySelector('[data-testid="now-playing-widget-v2"]') ||
            scope.querySelector('[data-testid^="now-playing-widget-v"]');

        if (widgetV2) {
            const byline =
                widgetV2.querySelector('[data-testid="now-playing-widget-v2-byline"]') ||
                widgetV2.querySelector('[data-testid$="-byline"]');
            let container = null;
            let artistEl = null;

            if (byline) {
                let cur = byline;
                while (cur && cur.parentElement && cur.parentElement !== widgetV2) {
                    cur = cur.parentElement;
                }
                if (cur && cur.parentElement === widgetV2) {
                    container = cur;
                    let aCur = byline;
                    while (aCur && aCur.parentElement && aCur.parentElement !== container) {
                        aCur = aCur.parentElement;
                    }
                    if (aCur && aCur.parentElement === container) {
                        artistEl = aCur;
                    }
                }
            }

            // Fallback when byline is absent (e.g. local file with no artist metadata)
            if (!container) {
                const coverArt = widgetV2.querySelector('[data-testid="cover-art-container"]');
                const candidate = coverArt?.nextElementSibling;
                if (candidate && candidate.children && candidate.children.length > 0) {
                    container = candidate;
                }
            }

            if (container) {
                const directChildren = Array.from(container.children).filter(
                    (el) => el.id !== PRODUCER_EL_ID
                );

                let titleEl = null;
                if (artistEl) {
                    const artistIdx = directChildren.indexOf(artistEl);
                    if (artistIdx > 0) {
                        titleEl = directChildren[artistIdx - 1];
                    }
                }

                if (!titleEl) {
                    titleEl =
                        directChildren.find(
                            (el) =>
                                el !== artistEl &&
                                !el.querySelector?.('[data-testid="context-item-info-quality"]') &&
                                ((el.textContent || "").trim().length > 0 || Boolean(el.querySelector?.("a")))
                        ) ||
                        directChildren.find((el) => el !== artistEl) ||
                        null;
                }

                if (!artistEl && titleEl) {
                    const titleIdx = directChildren.indexOf(titleEl);
                    const next = directChildren[titleIdx + 1];
                    if (next && !next.querySelector?.('[data-testid="context-item-info-quality"]')) {
                        artistEl = next;
                    }
                }

                if (titleEl) {
                    return {
                        container,
                        titleEl,
                        artistEl,
                        isGrid: false,
                        version: "v2"
                    };
                }
            }
        }

        // 2. Legacy Now Playing Widget / older Spotify versions (strictly scoped away from right sidebar NPV)
        const legacyWidget =
            scope.querySelector('[data-testid="now-playing-widget"]') ||
            doc.querySelector('[data-testid="now-playing-widget"]');
        const legacyScope = legacyWidget || playbar;

        if (legacyScope) {
            let titleEl = null;
            for (const sel of LEGACY_TITLE_SELECTORS) {
                const el = legacyScope.querySelector(sel);
                if (el && !isInsideNowPlayingView(el)) {
                    titleEl = el;
                    break;
                }
            }

            if (titleEl) {
                const trackInfoName = titleEl.closest?.(".main-trackInfo-name");
                if (trackInfoName && trackInfoName.parentElement) {
                    titleEl = trackInfoName;
                }
                const container = titleEl.parentElement;
                if (container) {
                    const artistEl =
                        container.querySelector?.(".main-trackInfo-artists") ||
                        container.querySelector?.('[data-testid="context-item-info-subtitles"]')?.closest?.(".main-trackInfo-artists") ||
                        null;
                    const isGrid = Boolean(container.classList?.contains("main-trackInfo-container"));
                    return {
                        container,
                        titleEl,
                        artistEl,
                        isGrid,
                        version: "legacy"
                    };
                }
            }
        }

        return null;
    }

    function nextNonProducerSibling(el) {
        let sib = el ? el.nextSibling : null;
        while (sib && sib.id === PRODUCER_EL_ID) {
            sib = sib.nextSibling;
        }
        return sib;
    }

    function applyProducerDOM(doc, producersText, placement = "below") {
        if (!doc) return false;
        let producerEl = doc.getElementById(PRODUCER_EL_ID);

        if (!producersText) {
            if (producerEl) {
                const oldParent = producerEl.parentElement;
                producerEl.remove();
                if (oldParent && oldParent.hasAttribute?.("data-genius-placement")) {
                    oldParent.removeAttribute("data-genius-placement");
                }
            }
            if (typeof doc.querySelectorAll === "function") {
                doc.querySelectorAll("[data-genius-placement]").forEach((el) => {
                    el.removeAttribute("data-genius-placement");
                });
            }
            return true;
        }

        const target = resolveTrackInfoDOM(doc);
        if (!target || !target.container || !target.titleEl) return false;

        const { container, titleEl, artistEl, isGrid } = target;

        if (!producerEl) {
            producerEl = doc.createElement("div");
            producerEl.id = PRODUCER_EL_ID;
        }

        if (producerEl.parentElement && producerEl.parentElement !== container) {
            producerEl.parentElement.removeAttribute?.("data-genius-placement");
        }

        if (isGrid) {
            if (container.getAttribute?.("data-genius-placement") !== placement) {
                container.setAttribute?.("data-genius-placement", placement);
            }
        } else if (container.hasAttribute?.("data-genius-placement")) {
            container.removeAttribute("data-genius-placement");
        }

        let refNode = null;
        if (placement === "above") {
            refNode = titleEl;
        } else if (placement === "between") {
            refNode = (artistEl && artistEl.parentNode === container)
                ? artistEl
                : nextNonProducerSibling(titleEl);
        } else {
            // "below" (default)
            const anchor = artistEl || titleEl;
            refNode = nextNonProducerSibling(anchor);
        }

        const alreadyInPosition =
            producerEl.parentElement === container &&
            producerEl.nextSibling === refNode;

        if (!alreadyInPosition) {
            if (refNode && refNode.parentNode === container) {
                container.insertBefore(producerEl, refNode);
            } else {
                container.appendChild(producerEl);
            }
        }

        if (producerEl.textContent !== producersText) {
            producerEl.textContent = producersText;
        }
        if (producerEl.title !== producersText) {
            producerEl.title = producersText;
        }

        return true;
    }

    function buildGeniusRequest(path, token, proxyUrl, signal) {
        const cleanProxy = proxyUrl ? proxyUrl.replace(/\/+$/, "") : "";
        const fetchOpts = signal ? { signal } : {};
        if (cleanProxy) {
            fetchOpts.headers = { "Authorization": `Bearer ${token}` };
            return { url: `${cleanProxy}${path}`, opts: fetchOpts };
        }
        const sep = path.includes("?") ? "&" : "?";
        return {
            url: `https://api.genius.com${path}${sep}access_token=${encodeURIComponent(token)}`,
            opts: fetchOpts
        };
    }

    // Export pure helpers when loaded in Node.js (for automated test suite)
    if (typeof module !== "undefined" && module.exports && typeof window === "undefined") {
        module.exports = {
            PRODUCER_EL_ID,
            PLAYBAR_SELECTORS,
            LEGACY_TITLE_SELECTORS,
            cleanInvisibleChars,
            levenshtein,
            normalizeString,
            normalizeForCompare,
            cleanBrackets,
            parseSpotifyArtists,
            isMatchingResult,
            scoreCandidate,
            selectBestMatch,
            extractProducers,
            buildGeniusRequest,
            findPlaybar,
            resolveTrackInfoDOM,
            applyProducerDOM
        };
        return;
    }

    // --- SPICETIFY EXTENSION RUNTIME ---
    function initExtension() {
        if (
            typeof Spicetify === "undefined" ||
            !Spicetify.Player ||
            !Spicetify.Platform ||
            !Spicetify.Menu ||
            !Spicetify.PopupModal ||
            !Spicetify.showNotification ||
            !Spicetify.LocalStorage
        ) {
            setTimeout(initExtension, 100);
            return;
        }

        if (window.__geniusProducersLoaded) {
            console.log("[GeniusProducers] Already loaded, skipping re-init");
            return;
        }
        window.__geniusProducersLoaded = true;

        // --- OPTIONAL EMBEDDED FALLBACK TOKEN ---
        // If you want your token to NEVER be lost under any circumstances (even full browser data wipe),
        // you can paste it between the quotes below. The extension will automatically restore it into storage!
        const DEFAULT_TOKEN = "";

        // --- STRINGS (i18n) ---
        const STRINGS = {
            en: {
                noTitleOrArtist: "Missing track title or artist",
                needToken: "Please set your Genius Access Token in settings (Genius Producers Settings).",
                tokenAuthError: "Invalid Genius API Token (401). Please check your token in settings.",
                rateLimitError: "Genius API rate limit reached (429). Please wait a moment.",
                searchError: (code) => `Search error: ${code}`,
                trackNotFound: (q) => `Track not found on Genius: ${q}`,
                noProducers: "Genius has no producer credits for this track",
                networkError: (msg) => `Network error: ${msg}`,
                timeoutError: "Request timed out",
                settingsTitle: "Genius Producers Settings",
                tokenLabel: "Genius API Access Token",
                tokenHelpLink: "How to get a Genius API token",
                tokenPlaceholder: "Enter your Genius API Access Token...",
                proxyLabel: "Proxy URL (Optional)",
                proxyHint: "Required only if your network or ISP blocks genius.com directly",
                proxyPlaceholder: "https://your-proxy.com",
                enableLabel: "Enable Extension",
                disableLocalLabel: "Disable on local files",
                placementLabel: "Position in Player",
                placementAbove: "Above track title",
                placementBetween: "Between title & artist",
                placementBelow: "Below artist name (Default)",
                langLabel: "Language",
                langAuto: "Auto",
                testButton: "Test Search (Manual)",
                saveButton: "Save",
                settingsSaved: "Settings saved & synced!",
                exportButton: "Copy Backup",
                importButton: "Restore Backup",
                importPlaceholder: "Paste your backup JSON here...",
                importConfirm: "Apply Backup",
                importCancel: "Cancel",
                clearCacheButton: (n) => `Clear Cache (${n})`,
                cacheCleared: "Producer cache cleared!",
                backupCopied: "Settings copied to clipboard!",
                backupCopyFailed: "Could not copy to clipboard.",
                backupRestored: "Settings successfully restored!",
                invalidBackup: "Invalid backup format.",
                searching: (title) => `Searching producers for ${title}...`,
                noTrackPlaying: "No track playing or data not found.",
                extensionDisabled: "Extension is currently disabled.",
                localFilesDisabled: "Disabled for local files (change in settings).",
                unsupportedContent: "Producer credits are only available for music tracks.",
                tokenInvalid: "Invalid Token format (must not contain spaces)",
                tokenValid: "Token format valid",
                tokenShow: "Show",
                tokenHide: "Hide",
                testNoMatch: "Genius has no match for this track",
                songDetailsError: (code) => `Song details error: ${code}`
            },
            ru: {
                noTitleOrArtist: "Нет названия или артиста",
                needToken: "Пожалуйста, укажите Genius Access Token в настройках (Настройки Genius Producers).",
                tokenAuthError: "Неверный Genius API Token (401). Проверьте токен в настройках.",
                rateLimitError: "Превышен лимит запросов к Genius API (429). Подождите немного.",
                searchError: (code) => `Ошибка поиска: ${code}`,
                trackNotFound: (q) => `Трек не найден на Genius: ${q}`,
                noProducers: "На Genius у этого трека не указаны продюсеры",
                networkError: (msg) => `Сетевая ошибка: ${msg}`,
                timeoutError: "Превышено время ожидания запроса",
                settingsTitle: "Настройки Genius Producers",
                tokenLabel: "Genius API Access Token",
                tokenHelpLink: "Как получить Genius API токен",
                tokenPlaceholder: "Введите ваш Genius API Access Token...",
                proxyLabel: "URL Прокси (Опционально)",
                proxyHint: "Нужен только если ваша сеть или провайдер блокирует доступ к genius.com",
                proxyPlaceholder: "https://your-proxy.com",
                enableLabel: "Включить расширение",
                disableLocalLabel: "Отключить для локальных файлов",
                placementLabel: "Позиция в плеере",
                placementAbove: "Над названием трека",
                placementBetween: "Между названием и артистом",
                placementBelow: "Под именем артиста (по умолчанию)",
                langLabel: "Язык",
                langAuto: "Авто",
                testButton: "Тестовый поиск (вручную)",
                saveButton: "Сохранить",
                settingsSaved: "Настройки сохранены и синхронизированы!",
                exportButton: "Скопировать бэкап",
                importButton: "Восстановить бэкап",
                importPlaceholder: "Вставьте JSON бэкапа сюда...",
                importConfirm: "Применить бэкап",
                importCancel: "Отмена",
                clearCacheButton: (n) => `Очистить кэш (${n})`,
                cacheCleared: "Кэш продюсеров очищен!",
                backupCopied: "Бэкап скопирован в буфер обмена!",
                backupCopyFailed: "Не удалось скопировать в буфер обмена.",
                backupRestored: "Настройки успешно восстановлены!",
                invalidBackup: "Неверный формат бэкапа.",
                searching: (title) => `Ищем продюсеров для ${title}...`,
                noTrackPlaying: "Трек не играет или данные не найдены.",
                extensionDisabled: "Расширение сейчас отключено.",
                localFilesDisabled: "Отключено для локальных файлов (измените в настройках).",
                unsupportedContent: "Продюсеры отображаются только для музыкальных треков.",
                tokenInvalid: "Неверный формат токена (не должен содержать пробелов)",
                tokenValid: "Формат токена корректен",
                tokenShow: "Показать",
                tokenHide: "Скрыть",
                testNoMatch: "На Genius нет точного совпадения для этого трека",
                songDetailsError: (code) => `Ошибка деталей трека: ${code}`
            }
        };

        function getLang() {
            const lang = Spicetify.LocalStorage.get("genius_producers_lang") || "auto";
            if (lang === "auto") {
                const sysLang = (Spicetify.Locale?.getLocale?.() || navigator.language || "en")
                    .substring(0, 2)
                    .toLowerCase();
                return STRINGS[sysLang] ? sysLang : "en";
            }
            return STRINGS[lang] ? lang : "en";
        }

        function _(key, ...args) {
            const lang = getLang();
            const val = (STRINGS[lang] && STRINGS[lang][key]) || STRINGS.en[key];
            return typeof val === "function" ? val(...args) : val;
        }

        // --- TIERED STORAGE ENGINE (IndexedDB + Existing Marketplace DB + LocalStorage + Self-Healing) ---
        const DB_NAME = "genius_producers_db";
        const DB_STORE = "settings";
        const DB_VERSION = 1;
        let cachedDB = null;

        function openDB() {
            if (cachedDB) return Promise.resolve(cachedDB);
            return new Promise((resolve) => {
                if (!window.indexedDB) return resolve(null);
                try {
                    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
                    req.onupgradeneeded = (e) => {
                        const db = e.target.result;
                        if (!db.objectStoreNames.contains(DB_STORE)) {
                            db.createObjectStore(DB_STORE, { keyPath: "key" });
                        }
                    };
                    req.onsuccess = () => {
                        cachedDB = req.result;
                        cachedDB.onclose = () => { cachedDB = null; };
                        cachedDB.onversionchange = () => {
                            try { cachedDB.close(); } catch {}
                            cachedDB = null;
                        };
                        resolve(cachedDB);
                    };
                    req.onerror = () => resolve(null);
                    req.onblocked = () => resolve(null);
                } catch {
                    resolve(null);
                }
            });
        }

        async function idbGet(key) {
            const db = await openDB();
            if (!db) return null;
            return new Promise((resolve) => {
                try {
                    const tx = db.transaction(DB_STORE, "readonly");
                    const store = tx.objectStore(DB_STORE);
                    const req = store.get(key);
                    req.onsuccess = () => resolve(req.result ? req.result.value : null);
                    req.onerror = () => resolve(null);
                } catch {
                    resolve(null);
                }
            });
        }

        async function idbSet(key, value) {
            const db = await openDB();
            if (!db) return false;
            return new Promise((resolve) => {
                try {
                    const tx = db.transaction(DB_STORE, "readwrite");
                    const store = tx.objectStore(DB_STORE);
                    const req = store.put({ key, value });
                    req.onsuccess = () => resolve(true);
                    req.onerror = () => resolve(false);
                } catch {
                    resolve(false);
                }
            });
        }

        async function hasMarketplaceDB() {
            if (!window.indexedDB || typeof window.indexedDB.databases !== "function") {
                return false;
            }
            try {
                const dbs = await window.indexedDB.databases();
                return Array.isArray(dbs) && dbs.some((d) => d.name === "spicetify-marketplace");
            } catch {
                return false;
            }
        }

        async function marketplaceIdbGet(key) {
            if (!(await hasMarketplaceDB())) return null;
            return new Promise((resolve) => {
                try {
                    // Open without version number so we match whatever schema version Marketplace uses
                    const req = window.indexedDB.open("spicetify-marketplace");
                    req.onsuccess = () => {
                        const db = req.result;
                        if (!db.objectStoreNames.contains("settings")) {
                            db.close();
                            return resolve(null);
                        }
                        try {
                            const tx = db.transaction("settings", "readonly");
                            const storeReq = tx.objectStore("settings").get("marketplace:" + key);
                            storeReq.onsuccess = () => resolve(storeReq.result ? storeReq.result.value : null);
                            storeReq.onerror = () => resolve(null);
                            tx.oncomplete = () => db.close();
                            tx.onerror = () => db.close();
                        } catch {
                            db.close();
                            resolve(null);
                        }
                    };
                    req.onerror = () => resolve(null);
                    req.onblocked = () => resolve(null);
                } catch {
                    resolve(null);
                }
            });
        }

        async function marketplaceIdbSet(key, value) {
            if (!(await hasMarketplaceDB())) return;
            try {
                const req = window.indexedDB.open("spicetify-marketplace");
                req.onsuccess = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains("settings")) {
                        db.close();
                        return;
                    }
                    try {
                        const tx = db.transaction("settings", "readwrite");
                        tx.objectStore("settings").put({ key: "marketplace:" + key, value });
                        tx.oncomplete = () => db.close();
                        tx.onerror = () => db.close();
                    } catch {
                        db.close();
                    }
                };
            } catch {}
        }

        const CONFIG_KEYS = [
            "genius_producers_token",
            "genius_producers_proxy",
            "genius_producers_lang",
            "genius_producers_enabled",
            "genius_producers_disable_local",
            "genius_producers_placement"
        ];

        async function initAndSyncConfig() {
            for (const key of CONFIG_KEYS) {
                let val = Spicetify.LocalStorage.get(key);

                if (val === null || val === undefined) {
                    val = await idbGet(key);
                }
                if (val === null || val === undefined) {
                    val = await marketplaceIdbGet(key);
                }
                if (key === "genius_producers_token" && (!val || !val.trim()) && DEFAULT_TOKEN && DEFAULT_TOKEN.trim()) {
                    val = DEFAULT_TOKEN.trim();
                }

                if (val !== null && val !== undefined) {
                    try { Spicetify.LocalStorage.set(key, val); } catch {}
                    idbSet(key, val);
                    marketplaceIdbSet(key, val);
                }
            }
        }

        function saveAllConfig(config) {
            for (const [key, value] of Object.entries(config)) {
                try { Spicetify.LocalStorage.set(key, value); } catch {}
                idbSet(key, value);
                marketplaceIdbSet(key, value);
            }
        }

        const configReady = initAndSyncConfig().catch((e) =>
            console.warn("[GeniusProducers] Config sync warning:", e)
        );

        // --- STATE ---
        let currentSongUri = null;
        let currentProducersText = "";
        let inFlightUri = null;
        let lastAttemptedUri = null;
        let activeAbortController = null;

        // --- CACHING (Positive Only & Sanitization) ---
        const CACHE_KEY = "genius_producers_cache";
        const MAX_CACHE_SIZE = 300;
        const CACHE_TTL = 30 * 24 * 60 * 60 * 1000; // 30 days

        function getCache() {
            try {
                return JSON.parse(Spicetify.LocalStorage.get(CACHE_KEY) || "{}");
            } catch {
                return {};
            }
        }

        function saveCache(cache) {
            try {
                Spicetify.LocalStorage.set(CACHE_KEY, JSON.stringify(cache));
            } catch (e) {
                console.warn("[GeniusProducers] Cache storage quota reached, evicting oldest half:", e);
                try {
                    const keys = Object.keys(cache);
                    keys.sort((a, b) => (cache[a]?.ts || 0) - (cache[b]?.ts || 0));
                    const half = Math.max(1, Math.floor(keys.length / 2));
                    for (let i = 0; i < half; i++) {
                        delete cache[keys[i]];
                    }
                    Spicetify.LocalStorage.set(CACHE_KEY, JSON.stringify(cache));
                } catch {}
            }
        }

        function sanitizeCache() {
            try {
                const cache = getCache();
                let changed = false;
                const now = Date.now();
                for (const [k, v] of Object.entries(cache)) {
                    if (!v || !v.text || v.negative || !v.ts || (now - v.ts) >= CACHE_TTL) {
                        delete cache[k];
                        changed = true;
                    }
                }
                if (changed) saveCache(cache);
            } catch {}
        }
        sanitizeCache();

        function getCacheCount() {
            return Object.keys(getCache()).length;
        }

        function clearCache() {
            try {
                Spicetify.LocalStorage.remove(CACHE_KEY);
            } catch {
                saveCache({});
            }
        }

        function getFromCache(uri) {
            if (!uri) return null;
            const cache = getCache();
            const entry = cache[uri];
            if (entry && entry.text) {
                if ((Date.now() - entry.ts) < CACHE_TTL) {
                    return entry.text;
                }
                delete cache[uri];
                saveCache(cache);
            }
            return null;
        }

        function setToCache(uri, text) {
            if (!uri || !text) return; // Never store empty/negative entries in persistent cache
            const cache = getCache();
            cache[uri] = { text, ts: Date.now() };

            const keys = Object.keys(cache);
            if (keys.length > MAX_CACHE_SIZE) {
                keys.sort((a, b) => (cache[a]?.ts || 0) - (cache[b]?.ts || 0));
                for (let i = 0; i < keys.length - MAX_CACHE_SIZE; i++) {
                    delete cache[keys[i]];
                }
            }
            saveCache(cache);
        }

        // --- GENIUS API FETCHING WITH CASCADE FALLBACKS ---
        async function fetchProducers(title, rawArtist, spotifyArtists = [], isManual = false) {
            if (!title || !rawArtist) return { text: "", error: _("noTitleOrArtist") };

            const token = (Spicetify.LocalStorage.get("genius_producers_token") || DEFAULT_TOKEN || "").trim();
            if (!token) return { text: "", error: _("needToken") };

            const proxyUrl = (Spicetify.LocalStorage.get("genius_producers_proxy") || "").trim();

            if (activeAbortController) {
                activeAbortController.abort();
            }
            const controller = new AbortController();
            activeAbortController = controller;
            const signal = controller.signal;

            let timedOut = false;
            let timeoutId = null;

            try {
                timeoutId = setTimeout(() => {
                    timedOut = true;
                    controller.abort();
                }, 10000);

                const cleanTitle = cleanBrackets(title);
                // Also handle unbracketed "Song feat. Artist" for search queries
                const noFeatTitle = cleanTitle.replace(/\s+(?:feat\.?|ft\.?)\s+.*$/i, "").trim();
                const primaryArtist = (spotifyArtists && spotifyArtists[0]) || rawArtist;

                const queries = [];
                const addQuery = (q) => {
                    const trimmed = cleanInvisibleChars(q);
                    if (trimmed && !queries.includes(trimmed)) queries.push(trimmed);
                };

                if (noFeatTitle && primaryArtist) addQuery(`${noFeatTitle} ${primaryArtist}`);
                if (cleanTitle && cleanTitle !== noFeatTitle && primaryArtist) addQuery(`${cleanTitle} ${primaryArtist}`);
                if (noFeatTitle && noFeatTitle.length > 2) addQuery(noFeatTitle);
                if (title && title !== cleanTitle && primaryArtist) addQuery(`${title} ${primaryArtist}`);

                let matchedHit = null;
                let lastHttpError = null;

                for (const q of queries) {
                    if (signal.aborted) {
                        return timedOut
                            ? { text: "", error: _("networkError", _("timeoutError")) }
                            : { text: "", error: "Aborted", aborted: true };
                    }

                    const encQuery = encodeURIComponent(q);
                    const { url, opts } = buildGeniusRequest(`/search?q=${encQuery}`, token, proxyUrl, signal);

                    const searchRes = await fetch(url, opts);
                    if (!searchRes.ok) {
                        if (searchRes.status === 401) return { text: "", error: _("tokenAuthError") };
                        if (searchRes.status === 429) return { text: "", error: _("rateLimitError") };
                        lastHttpError = searchRes.status;
                        continue;
                    }

                    const searchData = await searchRes.json();
                    const hits = searchData.response?.hits || [];
                    const best = selectBestMatch(hits, title, rawArtist, spotifyArtists);
                    if (best) {
                        matchedHit = best;
                        break;
                    }
                }

                if (!matchedHit) {
                    if (lastHttpError && isManual) {
                        return { text: "", error: _("searchError", lastHttpError) };
                    }
                    return { text: "", error: isManual ? _("testNoMatch") : "" };
                }

                if (signal.aborted) {
                    return timedOut
                        ? { text: "", error: _("networkError", _("timeoutError")) }
                        : { text: "", error: "Aborted", aborted: true };
                }

                const songId = matchedHit.id;
                const { url: songReqUrl, opts: songFetchOpts } = buildGeniusRequest(
                    `/songs/${songId}`,
                    token,
                    proxyUrl,
                    signal
                );

                const songRes = await fetch(songReqUrl, songFetchOpts);
                if (!songRes.ok) {
                    if (songRes.status === 401) return { text: "", error: _("tokenAuthError") };
                    if (songRes.status === 429) return { text: "", error: _("rateLimitError") };
                    return { text: "", error: _("songDetailsError", songRes.status) };
                }

                const songData = await songRes.json();
                const song = songData.response?.song;
                const producerList = extractProducers(song);

                if (producerList.length > 0) {
                    return { text: `(prod. by ${producerList.join(", ")})`, error: "" };
                }
                return { text: "", error: _("noProducers") };
            } catch (e) {
                if (e.name === "AbortError" || signal.aborted) {
                    if (timedOut) {
                        return { text: "", error: _("networkError", _("timeoutError")) };
                    }
                    return { text: "", error: "Aborted", aborted: true };
                }
                return {
                    text: "",
                    error: _("networkError", proxyUrl ? `Proxy unavailable or ${e.message}` : e.message)
                };
            } finally {
                if (timeoutId) clearTimeout(timeoutId);
                if (activeAbortController === controller) {
                    activeAbortController = null;
                }
            }
        }

        // --- STYLES & DOM INJECTION ---
        function injectStyles() {
            if (document.getElementById(STYLE_EL_ID)) return;
            const style = document.createElement("style");
            style.id = STYLE_EL_ID;
            style.textContent = `
                #${PRODUCER_EL_ID} {
                    font-family: var(--encore-body-font-stack, inherit);
                    font-size: var(--encore-text-size-smaller-2, 0.75rem);
                    font-weight: 400;
                    color: var(--text-subdued, var(--spice-subtext, #b3b3b3));
                    margin: 1px 0;
                    line-height: 1.25;
                    width: 100%;
                    max-width: 100%;
                    min-width: 0;
                    overflow: hidden;
                    text-overflow: ellipsis;
                    white-space: nowrap;
                    display: block;
                    box-sizing: border-box;
                }

                /* Legacy CSS Grid support for .main-trackInfo-container */
                .main-trackInfo-container[data-genius-placement="above"] {
                    grid-template: "pretitle pretitle" "producer producer" "title title" "badges subtitle" "quality quality" / auto 1fr !important;
                }
                .main-trackInfo-container[data-genius-placement="between"] {
                    grid-template: "pretitle pretitle" "title title" "producer producer" "badges subtitle" "quality quality" / auto 1fr !important;
                }
                .main-trackInfo-container[data-genius-placement="below"] {
                    grid-template: "pretitle pretitle" "title title" "badges subtitle" "producer producer" "quality quality" / auto 1fr !important;
                }
                .main-trackInfo-container > #${PRODUCER_EL_ID} {
                    grid-area: producer;
                }

                /* Settings UI */
                .genius-settings-container { display: flex; flex-direction: column; gap: 14px; }
                .genius-settings-label { font-weight: 600; color: var(--spice-text, #fff); display: flex; flex-direction: column; gap: 6px; font-size: 0.9rem; }
                .genius-settings-input, .genius-settings-select, .genius-settings-textarea {
                    width: 100%;
                    padding: 8px 10px;
                    border-radius: 6px;
                    border: 1px solid rgba(255, 255, 255, 0.16);
                    background: var(--spice-main-elevated, #242424);
                    color: var(--spice-text, #fff);
                    box-sizing: border-box;
                    font-family: inherit;
                    font-size: 0.875rem;
                }
                .genius-settings-input:focus, .genius-settings-select:focus, .genius-settings-textarea:focus {
                    outline: none;
                    border-color: var(--spice-button, #1db954);
                }
                .genius-settings-token-wrap { display: flex; gap: 6px; align-items: center; }
                .genius-settings-token-wrap .genius-settings-input { flex: 1; }
                .genius-settings-btn {
                    padding: 8px 16px;
                    border-radius: 20px;
                    border: none;
                    cursor: pointer;
                    font-weight: 700;
                    font-size: 0.85rem;
                    transition: transform 0.1s ease, filter 0.15s ease;
                }
                .genius-settings-btn:hover { filter: brightness(1.1); }
                .genius-settings-btn:active { transform: scale(0.98); }
                .genius-settings-btn-primary { background: var(--spice-button, #1db954); color: #000; }
                .genius-settings-btn-secondary { background: rgba(255, 255, 255, 0.14); color: var(--spice-text, #fff); }
                .genius-settings-btn-sm { padding: 5px 12px; font-size: 0.78rem; border-radius: 14px; font-weight: 600; }
                .genius-settings-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
                .genius-settings-actions-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 2px; }
                .genius-settings-hint { font-size: 0.78rem; font-weight: 400; color: var(--spice-subtext, #b3b3b3); }
                .genius-settings-link { color: var(--spice-button, #1db954) !important; text-decoration: underline !important; font-weight: 500; }
                .genius-settings-toggle {
                    position: relative;
                    display: inline-block;
                    width: 38px;
                    height: 20px;
                    flex-shrink: 0;
                    cursor: pointer;
                }
                .genius-settings-toggle input { opacity: 0; width: 0; height: 0; position: absolute; }
                .genius-settings-slider {
                    position: absolute;
                    inset: 0;
                    background: rgba(255, 255, 255, 0.25);
                    border-radius: 20px;
                    transition: background 0.18s ease;
                }
                .genius-settings-slider::before {
                    content: "";
                    position: absolute;
                    height: 14px;
                    width: 14px;
                    left: 3px;
                    top: 3px;
                    background: #fff;
                    border-radius: 50%;
                    transition: transform 0.18s ease;
                }
                .genius-settings-toggle input:checked + .genius-settings-slider {
                    background: var(--spice-button, #1db954);
                }
                .genius-settings-toggle input:checked + .genius-settings-slider::before {
                    transform: translateX(18px);
                }
                .genius-settings-restore-box {
                    display: none;
                    flex-direction: column;
                    gap: 8px;
                    padding: 10px;
                    border-radius: 8px;
                    background: rgba(255, 255, 255, 0.05);
                    border: 1px solid rgba(255, 255, 255, 0.1);
                }
                .genius-settings-restore-box.open { display: flex; }
            `;
            document.head.appendChild(style);
        }

        function injectDOM() {
            injectStyles();
            const placement = Spicetify.LocalStorage.get("genius_producers_placement") || "below";
            applyProducerDOM(document, currentProducersText, placement);
        }

        function clearCurrentDisplay(uri = null) {
            if (activeAbortController) {
                activeAbortController.abort();
                activeAbortController = null;
            }
            inFlightUri = null;
            currentSongUri = uri;
            currentProducersText = "";
            injectDOM();
        }

        function getCurrentTrack() {
            if (Spicetify.Player.data) {
                if (Spicetify.Player.data.item) return Spicetify.Player.data.item;
                if (Spicetify.Player.data.track) return Spicetify.Player.data.track;
            }
            if (typeof Spicetify.Player.getTrack === "function") return Spicetify.Player.getTrack();
            return null;
        }

        async function update(showToast = false, forceRefresh = false) {
            await configReady;

            const isEnabled = Spicetify.LocalStorage.get("genius_producers_enabled") !== "false";
            if (!isEnabled) {
                clearCurrentDisplay(null);
                if (showToast) Spicetify.showNotification(_("extensionDisabled"));
                return;
            }

            const item = getCurrentTrack();
            if (!item) {
                clearCurrentDisplay(null);
                if (showToast) Spicetify.showNotification(_("noTrackPlaying"));
                return;
            }

            const type = item.type || item.track_type;
            const uri = item.uri || "";
            const isLocal = uri.startsWith("spotify:local:") || Boolean(item.isLocal || item.is_local);
            const isAd = uri.startsWith("spotify:ad:") || type === "ad";

            if (isAd || (type && type !== "track" && type !== "local" && type !== "song")) {
                clearCurrentDisplay(uri);
                lastAttemptedUri = uri;
                if (showToast) Spicetify.showNotification(_("unsupportedContent"));
                return;
            }

            const disableLocal = Spicetify.LocalStorage.get("genius_producers_disable_local") !== "false";
            if (isLocal && disableLocal) {
                clearCurrentDisplay(uri);
                lastAttemptedUri = uri;
                if (showToast) Spicetify.showNotification(_("localFilesDisabled"));
                return;
            }

            const title = item.metadata?.title || item.name;
            const rawArtist = item.metadata?.artist_name || (item.artists && item.artists[0]?.name);
            const spotifyArtists = parseSpotifyArtists(item);

            if (!title || !rawArtist) {
                clearCurrentDisplay(uri);
                if (showToast) Spicetify.showNotification(_("noTitleOrArtist"));
                return;
            }

            // Already displaying valid producers for this exact song
            if (!forceRefresh && uri && uri === currentSongUri && currentProducersText) {
                injectDOM();
                if (showToast) Spicetify.showNotification(currentProducersText);
                return;
            }

            // Avoid aborting & restarting an already in-flight search for the same track
            if (!forceRefresh && uri && uri === inFlightUri) {
                return;
            }

            // Avoid spamming Genius API on pause/play for a track we already checked during this playback
            if (!forceRefresh && uri && uri === currentSongUri && uri === lastAttemptedUri) {
                injectDOM();
                return;
            }

            if (forceRefresh && uri) {
                const cache = getCache();
                if (cache[uri]) {
                    delete cache[uri];
                    saveCache(cache);
                }
                lastAttemptedUri = null;
            }

            currentSongUri = uri;

            // Fast-path: valid cached producers
            const cached = getFromCache(uri);
            if (!forceRefresh && cached) {
                currentProducersText = cached;
                lastAttemptedUri = uri;
                injectDOM();
                if (showToast) Spicetify.showNotification(cached);
                return;
            }

            if (showToast) {
                Spicetify.showNotification(_("searching", title));
            }

            currentProducersText = "";
            injectDOM();

            inFlightUri = uri;
            const res = await fetchProducers(title, rawArtist, spotifyArtists, showToast);
            if (inFlightUri === uri) {
                inFlightUri = null;
            }

            if (res.aborted) {
                return;
            }

            if (currentSongUri === uri) {
                lastAttemptedUri = uri;
                currentProducersText = res.text;
                if (res.text) {
                    setToCache(uri, res.text);
                }
                injectDOM();
                if (showToast) {
                    if (res.text) {
                        Spicetify.showNotification(res.text);
                    } else if (res.error) {
                        Spicetify.showNotification(res.error);
                    }
                }
            }
        }

        // --- SETTINGS UI ---
        function createToggleRow(labelText, initialChecked) {
            const row = document.createElement("div");
            row.className = "genius-settings-row";

            const span = document.createElement("span");
            span.style.color = "var(--spice-text, #fff)";
            span.style.fontWeight = "600";
            span.style.fontSize = "0.9rem";
            span.textContent = labelText;

            const toggle = document.createElement("label");
            toggle.className = "genius-settings-toggle";
            const input = document.createElement("input");
            input.type = "checkbox";
            input.checked = initialChecked;
            const slider = document.createElement("span");
            slider.className = "genius-settings-slider";

            toggle.appendChild(input);
            toggle.appendChild(slider);
            row.appendChild(span);
            row.appendChild(toggle);

            return { row, input };
        }

        function openSettings() {
            injectStyles();
            const container = document.createElement("div");
            container.className = "genius-settings-container";

            // Enable Toggle
            const { row: enableRow, input: enableCheck } = createToggleRow(
                _("enableLabel"),
                Spicetify.LocalStorage.get("genius_producers_enabled") !== "false"
            );
            container.appendChild(enableRow);

            // Disable on Local Toggle
            const { row: localRow, input: localCheck } = createToggleRow(
                _("disableLocalLabel"),
                Spicetify.LocalStorage.get("genius_producers_disable_local") !== "false"
            );
            container.appendChild(localRow);

            // Placement Select
            const placementLabel = document.createElement("label");
            placementLabel.className = "genius-settings-label";
            placementLabel.textContent = _("placementLabel");
            const placementSelect = document.createElement("select");
            placementSelect.className = "genius-settings-select";
            const placements = [
                { v: "below", t: _("placementBelow") },
                { v: "between", t: _("placementBetween") },
                { v: "above", t: _("placementAbove") }
            ];
            const currentPlacement = Spicetify.LocalStorage.get("genius_producers_placement") || "below";
            placements.forEach((p) => {
                const opt = document.createElement("option");
                opt.value = p.v;
                opt.textContent = p.t;
                if (p.v === currentPlacement) opt.selected = true;
                placementSelect.appendChild(opt);
            });
            placementLabel.appendChild(placementSelect);
            container.appendChild(placementLabel);

            // Language Select
            const langLabel = document.createElement("label");
            langLabel.className = "genius-settings-label";
            langLabel.textContent = _("langLabel");
            const langSelect = document.createElement("select");
            langSelect.className = "genius-settings-select";
            const langs = [
                { v: "auto", t: _("langAuto") },
                { v: "en", t: "English" },
                { v: "ru", t: "Русский" }
            ];
            const currentLang = Spicetify.LocalStorage.get("genius_producers_lang") || "auto";
            langs.forEach((l) => {
                const opt = document.createElement("option");
                opt.value = l.v;
                opt.textContent = l.t;
                if (l.v === currentLang) opt.selected = true;
                langSelect.appendChild(opt);
            });
            langLabel.appendChild(langSelect);
            container.appendChild(langLabel);

            // Token Input
            const tokenLabel = document.createElement("label");
            tokenLabel.className = "genius-settings-label";
            const tokenTitleSpan = document.createElement("span");
            tokenTitleSpan.textContent = _("tokenLabel");
            const tokenHintSpan = document.createElement("span");
            tokenHintSpan.className = "genius-settings-hint";
            const tokenLink = document.createElement("a");
            tokenLink.href = "https://genius.com/api-clients";
            tokenLink.target = "_blank";
            tokenLink.rel = "noopener noreferrer";
            tokenLink.className = "genius-settings-link";
            tokenLink.textContent = _("tokenHelpLink");
            tokenHintSpan.appendChild(tokenLink);
            tokenLabel.appendChild(tokenTitleSpan);
            tokenLabel.appendChild(tokenHintSpan);

            const tokenWrap = document.createElement("div");
            tokenWrap.className = "genius-settings-token-wrap";
            const tokenInput = document.createElement("input");
            tokenInput.className = "genius-settings-input";
            tokenInput.type = "password";
            tokenInput.value = Spicetify.LocalStorage.get("genius_producers_token") || DEFAULT_TOKEN || "";
            tokenInput.placeholder = _("tokenPlaceholder");

            const toggleTokenVisBtn = document.createElement("button");
            toggleTokenVisBtn.type = "button";
            toggleTokenVisBtn.className = "genius-settings-btn genius-settings-btn-secondary genius-settings-btn-sm";
            toggleTokenVisBtn.textContent = _("tokenShow");
            toggleTokenVisBtn.onclick = () => {
                const showing = tokenInput.type === "text";
                tokenInput.type = showing ? "password" : "text";
                toggleTokenVisBtn.textContent = showing ? _("tokenShow") : _("tokenHide");
            };

            tokenWrap.appendChild(tokenInput);
            tokenWrap.appendChild(toggleTokenVisBtn);
            tokenLabel.appendChild(tokenWrap);

            const tokenStatus = document.createElement("div");
            tokenStatus.style.fontSize = "0.78rem";
            tokenStatus.style.fontWeight = "500";
            tokenLabel.appendChild(tokenStatus);

            function validateToken() {
                const val = tokenInput.value.trim();
                if (!val) {
                    tokenStatus.textContent = "";
                    return;
                }
                if (val.includes(" ")) {
                    tokenStatus.textContent = _("tokenInvalid");
                    tokenStatus.style.color = "#E22134";
                } else {
                    tokenStatus.textContent = _("tokenValid");
                    tokenStatus.style.color = "#1DB954";
                }
            }
            tokenInput.addEventListener("input", validateToken);
            validateToken();
            container.appendChild(tokenLabel);

            // Proxy Input
            const proxyLabel = document.createElement("label");
            proxyLabel.className = "genius-settings-label";
            const proxyTitleSpan = document.createElement("span");
            proxyTitleSpan.textContent = _("proxyLabel");
            const proxyHintSpan = document.createElement("span");
            proxyHintSpan.className = "genius-settings-hint";
            proxyHintSpan.textContent = _("proxyHint");
            const proxyInput = document.createElement("input");
            proxyInput.className = "genius-settings-input";
            proxyInput.type = "text";
            proxyInput.value = Spicetify.LocalStorage.get("genius_producers_proxy") || "";
            proxyInput.placeholder = _("proxyPlaceholder");
            proxyLabel.appendChild(proxyTitleSpan);
            proxyLabel.appendChild(proxyHintSpan);
            proxyLabel.appendChild(proxyInput);
            container.appendChild(proxyLabel);

            // Backup / Restore / Clear Cache Row
            const toolsRow = document.createElement("div");
            toolsRow.className = "genius-settings-actions-row";

            const exportBtn = document.createElement("button");
            exportBtn.type = "button";
            exportBtn.className = "genius-settings-btn genius-settings-btn-secondary genius-settings-btn-sm";
            exportBtn.textContent = _("exportButton");
            exportBtn.onclick = async () => {
                const backupData = {
                    token: tokenInput.value.trim(),
                    proxy: proxyInput.value.trim(),
                    lang: langSelect.value,
                    placement: placementSelect.value,
                    enabled: enableCheck.checked,
                    disableLocal: localCheck.checked
                };
                const json = JSON.stringify(backupData);
                try {
                    if (Spicetify.Platform?.ClipboardAPI?.copy) {
                        await Spicetify.Platform.ClipboardAPI.copy(json);
                    } else if (navigator.clipboard?.writeText) {
                        await navigator.clipboard.writeText(json);
                    } else {
                        throw new Error("Clipboard unavailable");
                    }
                    Spicetify.showNotification(_("backupCopied"));
                } catch {
                    Spicetify.showNotification(_("backupCopyFailed"));
                }
            };

            const importBtn = document.createElement("button");
            importBtn.type = "button";
            importBtn.className = "genius-settings-btn genius-settings-btn-secondary genius-settings-btn-sm";
            importBtn.textContent = _("importButton");

            const clearCacheBtn = document.createElement("button");
            clearCacheBtn.type = "button";
            clearCacheBtn.className = "genius-settings-btn genius-settings-btn-secondary genius-settings-btn-sm";
            clearCacheBtn.style.marginLeft = "auto";
            clearCacheBtn.textContent = _("clearCacheButton", getCacheCount());
            clearCacheBtn.onclick = () => {
                clearCache();
                lastAttemptedUri = null;
                clearCacheBtn.textContent = _("clearCacheButton", 0);
                Spicetify.showNotification(_("cacheCleared"));
            };

            toolsRow.appendChild(exportBtn);
            toolsRow.appendChild(importBtn);
            toolsRow.appendChild(clearCacheBtn);
            container.appendChild(toolsRow);

            // Inline Restore Box (replaces window.prompt which is disabled in Spotify CEF)
            const restoreBox = document.createElement("div");
            restoreBox.className = "genius-settings-restore-box";

            const restoreTextarea = document.createElement("textarea");
            restoreTextarea.className = "genius-settings-textarea";
            restoreTextarea.rows = 3;
            restoreTextarea.placeholder = _("importPlaceholder");

            const restoreActions = document.createElement("div");
            restoreActions.style.display = "flex";
            restoreActions.style.justifyContent = "flex-end";
            restoreActions.style.gap = "8px";

            const cancelRestoreBtn = document.createElement("button");
            cancelRestoreBtn.type = "button";
            cancelRestoreBtn.className = "genius-settings-btn genius-settings-btn-secondary genius-settings-btn-sm";
            cancelRestoreBtn.textContent = _("importCancel");
            cancelRestoreBtn.onclick = () => {
                restoreBox.classList.remove("open");
                restoreTextarea.value = "";
            };

            const applyRestoreBtn = document.createElement("button");
            applyRestoreBtn.type = "button";
            applyRestoreBtn.className = "genius-settings-btn genius-settings-btn-primary genius-settings-btn-sm";
            applyRestoreBtn.textContent = _("importConfirm");
            applyRestoreBtn.onclick = () => {
                const raw = restoreTextarea.value.trim();
                if (!raw) return;
                try {
                    const parsed = JSON.parse(raw);
                    if (typeof parsed !== "object" || parsed === null) throw new Error("Not object");
                    if (parsed.token !== undefined) tokenInput.value = String(parsed.token);
                    if (parsed.proxy !== undefined) proxyInput.value = String(parsed.proxy);
                    if (parsed.lang !== undefined) langSelect.value = String(parsed.lang);
                    if (parsed.placement !== undefined) placementSelect.value = String(parsed.placement);
                    if (parsed.enabled !== undefined) enableCheck.checked = Boolean(parsed.enabled);
                    if (parsed.disableLocal !== undefined) localCheck.checked = Boolean(parsed.disableLocal);
                    validateToken();
                    restoreBox.classList.remove("open");
                    restoreTextarea.value = "";
                    Spicetify.showNotification(_("backupRestored"));
                } catch {
                    Spicetify.showNotification(_("invalidBackup"));
                }
            };

            restoreActions.appendChild(cancelRestoreBtn);
            restoreActions.appendChild(applyRestoreBtn);
            restoreBox.appendChild(restoreTextarea);
            restoreBox.appendChild(restoreActions);
            container.appendChild(restoreBox);

            importBtn.onclick = () => {
                restoreBox.classList.toggle("open");
                if (restoreBox.classList.contains("open")) {
                    restoreTextarea.focus();
                }
            };

            // Action Buttons
            const buttonsDiv = document.createElement("div");
            buttonsDiv.style.display = "flex";
            buttonsDiv.style.justifyContent = "flex-end";
            buttonsDiv.style.gap = "10px";
            buttonsDiv.style.marginTop = "6px";

            function collectFormConfig() {
                return {
                    genius_producers_token: tokenInput.value.trim(),
                    genius_producers_proxy: proxyInput.value.trim(),
                    genius_producers_lang: langSelect.value,
                    genius_producers_placement: placementSelect.value,
                    genius_producers_enabled: enableCheck.checked ? "true" : "false",
                    genius_producers_disable_local: localCheck.checked ? "true" : "false"
                };
            }

            const testBtn = document.createElement("button");
            testBtn.type = "button";
            testBtn.className = "genius-settings-btn genius-settings-btn-secondary";
            testBtn.textContent = _("testButton");
            testBtn.onclick = () => {
                saveAllConfig(collectFormConfig());
                lastAttemptedUri = null;
                update(true, true);
            };

            const saveBtn = document.createElement("button");
            saveBtn.type = "button";
            saveBtn.className = "genius-settings-btn genius-settings-btn-primary";
            saveBtn.textContent = _("saveButton");
            saveBtn.onclick = () => {
                const prevToken = (Spicetify.LocalStorage.get("genius_producers_token") || "").trim();
                const prevProxy = (Spicetify.LocalStorage.get("genius_producers_proxy") || "").trim();
                const nextCfg = collectFormConfig();
                saveAllConfig(nextCfg);

                Spicetify.PopupModal.hide();
                Spicetify.showNotification(_("settingsSaved"));
                try {
                    if ("children" in menuItem) menuItem.children = _("settingsTitle");
                    else if ("_children" in menuItem) menuItem._children = _("settingsTitle");
                } catch {}

                // Immediately refresh placement & re-fetch if credentials/proxy changed or previously empty
                lastAttemptedUri = null;
                const credsChanged =
                    nextCfg.genius_producers_token !== prevToken ||
                    nextCfg.genius_producers_proxy !== prevProxy;

                injectDOM();
                update(false, credsChanged);
            };

            buttonsDiv.appendChild(testBtn);
            buttonsDiv.appendChild(saveBtn);
            container.appendChild(buttonsDiv);

            Spicetify.PopupModal.display({
                title: _("settingsTitle"),
                content: container,
                isLarge: false
            });
        }

        const menuItem = new Spicetify.Menu.Item(
            _("settingsTitle"),
            false,
            openSettings,
            `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>`
        );
        menuItem.register();

        // --- INSTANT LIFECYCLE & MULTI-TRIGGER DETECTION ---
        let updateDebounce = null;
        function triggerUpdate(force = false) {
            clearTimeout(updateDebounce);
            updateDebounce = setTimeout(() => update(false, force), 30);
        }

        const onPlayerEvent = () => triggerUpdate(false);
        Spicetify.Player.addEventListener("songchange", onPlayerEvent);
        Spicetify.Player.addEventListener("onplaypause", onPlayerEvent);

        // Playbar DOM Mutation Observer
        let observedPlaybar = null;
        let lastDomTitle = "";

        const observer = new MutationObserver((mutations) => {
            let relevant = false;
            for (const m of mutations) {
                if (
                    m.target?.id === PRODUCER_EL_ID ||
                    m.target?.parentElement?.id === PRODUCER_EL_ID
                ) {
                    continue;
                }
                if (
                    m.type === "childList" &&
                    m.addedNodes.length === 1 &&
                    m.addedNodes[0]?.id === PRODUCER_EL_ID &&
                    m.removedNodes.length === 0
                ) {
                    continue;
                }
                if (
                    m.type === "childList" &&
                    m.removedNodes.length === 1 &&
                    m.removedNodes[0]?.id === PRODUCER_EL_ID &&
                    m.addedNodes.length === 0
                ) {
                    continue;
                }
                relevant = true;
                break;
            }
            if (!relevant) return;

            const target = resolveTrackInfoDOM(document);
            if (!target) return;

            const currentTitleText = (target.titleEl.textContent || "").trim();
            if (currentTitleText && currentTitleText !== lastDomTitle) {
                lastDomTitle = currentTitleText;
                triggerUpdate(false);
                const track = getCurrentTrack();
                if (!track || track.uri !== currentSongUri) {
                    return;
                }
            }

            if (currentProducersText) {
                injectDOM();
            }
        });

        function attachObserver() {
            const playbar = findPlaybar(document);
            if (!playbar) return false;
            if (observedPlaybar === playbar && playbar.isConnected) return true;

            try { observer.disconnect(); } catch {}
            observedPlaybar = playbar;
            observer.observe(playbar, { childList: true, subtree: true });
            return true;
        }

        // Heartbeat monitor: catches playbar remounts, missed transitions, and Suspense re-renders
        const heartbeatInterval = setInterval(() => {
            if (!observedPlaybar || !observedPlaybar.isConnected) {
                attachObserver();
            }

            const track = getCurrentTrack();
            if (track?.uri && track.uri !== currentSongUri) {
                triggerUpdate(false);
                return;
            }

            if (currentProducersText) {
                const producerEl = document.getElementById(PRODUCER_EL_ID);
                if (!producerEl || !producerEl.isConnected) {
                    injectDOM();
                }
            }
        }, 1500);

        // Initial mount (supports Spotify 1.3.8+ [data-testid="now-playing-bar"], widget-v2, and legacy)
        const initInterval = setInterval(() => {
            if (findPlaybar(document) || resolveTrackInfoDOM(document)) {
                clearInterval(initInterval);
                attachObserver();
                triggerUpdate(false);
            }
        }, 250);

        // CLEANUP EXPORT (for hot-reload testing)
        window.__geniusProducersCleanup = () => {
            try { observer.disconnect(); } catch {}
            try { clearInterval(initInterval); } catch {}
            try { clearInterval(heartbeatInterval); } catch {}
            try { clearTimeout(updateDebounce); } catch {}
            try { if (activeAbortController) activeAbortController.abort(); } catch {}
            try { Spicetify.Player.removeEventListener("songchange", onPlayerEvent); } catch {}
            try { Spicetify.Player.removeEventListener("onplaypause", onPlayerEvent); } catch {}
            try { menuItem.deregister?.(); } catch {}
            try {
                const el = document.getElementById(PRODUCER_EL_ID);
                if (el) el.remove();
            } catch {}
            try {
                document.querySelectorAll("[data-genius-placement]").forEach((el) => {
                    el.removeAttribute("data-genius-placement");
                });
            } catch {}
            try {
                const style = document.getElementById(STYLE_EL_ID);
                if (style) style.remove();
            } catch {}
            try { if (cachedDB) { cachedDB.close(); cachedDB = null; } } catch {}
            delete window.__geniusProducersLoaded;
        };
    }

    initExtension();
})(typeof globalThis !== "undefined" ? globalThis : this);

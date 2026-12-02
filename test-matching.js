// Automated test suite for Genius Producers (imports directly from genius-producers.js)
const assert = require("assert");
const gp = require("./genius-producers.js");

const {
    PRODUCER_EL_ID,
    cleanInvisibleChars,
    normalizeString,
    cleanBrackets,
    parseSpotifyArtists,
    isMatchingResult,
    selectBestMatch,
    extractProducers,
    buildGeniusRequest,
    findPlaybar,
    resolveTrackInfoDOM,
    applyProducerDOM
} = gp;

// --- LIGHTWEIGHT MOCK DOM FOR SPOTIFY LAYOUT TESTS ---
class MockElement {
    constructor(tagName, attrs = {}, text = "") {
        this.tagName = tagName.toUpperCase();
        this.attributes = {};
        this.children = [];
        this.parentNode = null;
        this.parentElement = null;
        this._text = text;
        this.title = "";
        this.id = "";
        this.className = "";

        for (const [k, v] of Object.entries(attrs)) {
            this.setAttribute(k, v);
        }

        this.classList = {
            contains: (cls) => this.className.split(/\s+/).filter(Boolean).includes(cls),
            add: (cls) => {
                if (!this.classList.contains(cls)) {
                    this.className = (this.className ? `${this.className} ` : "") + cls;
                }
            }
        };
    }

    get textContent() {
        if (this.children.length === 0) return this._text;
        return this._text + this.children.map((c) => c.textContent).join("");
    }
    set textContent(val) {
        this._text = String(val ?? "");
        this.children = [];
    }

    get nextSibling() {
        if (!this.parentNode) return null;
        const idx = this.parentNode.children.indexOf(this);
        return idx >= 0 && idx + 1 < this.parentNode.children.length
            ? this.parentNode.children[idx + 1]
            : null;
    }
    get nextElementSibling() {
        return this.nextSibling;
    }
    get previousSibling() {
        if (!this.parentNode) return null;
        const idx = this.parentNode.children.indexOf(this);
        return idx > 0 ? this.parentNode.children[idx - 1] : null;
    }
    get previousElementSibling() {
        return this.previousSibling;
    }
    get lastChild() {
        return this.children.length > 0 ? this.children[this.children.length - 1] : null;
    }

    setAttribute(k, v) {
        const val = String(v);
        this.attributes[k] = val;
        if (k === "id") this.id = val;
        if (k === "class") this.className = val;
    }
    getAttribute(k) {
        return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
    }
    hasAttribute(k) {
        return Object.prototype.hasOwnProperty.call(this.attributes, k);
    }
    removeAttribute(k) {
        delete this.attributes[k];
        if (k === "id") this.id = "";
        if (k === "class") this.className = "";
    }

    appendChild(child) {
        if (child.parentNode) child.remove();
        this.children.push(child);
        child.parentNode = this;
        child.parentElement = this;
        return child;
    }

    insertBefore(newNode, refNode) {
        if (!refNode) return this.appendChild(newNode);
        if (newNode.parentNode) newNode.remove();
        const idx = this.children.indexOf(refNode);
        if (idx === -1) throw new Error("Reference node not a child");
        this.children.splice(idx, 0, newNode);
        newNode.parentNode = this;
        newNode.parentElement = this;
        return newNode;
    }

    remove() {
        if (!this.parentNode) return;
        const idx = this.parentNode.children.indexOf(this);
        if (idx !== -1) this.parentNode.children.splice(idx, 1);
        this.parentNode = null;
        this.parentElement = null;
    }

    matches(selector) {
        return selector.split(",").map((s) => s.trim()).some((part) => {
            if (!part) return false;
            // Support tag[attr="val"], [attr="val"], [attr^="val"], [attr$="val"], [attr], .class, #id, tag
            const attrMatch = part.match(/^([a-z0-9]*)?\[([a-zA-Z0-9_-]+)(?:([\^$]?=)"([^"]*)")?\]$/i);
            if (attrMatch) {
                const [, tag, attr, op, val] = attrMatch;
                if (tag && this.tagName !== tag.toUpperCase()) return false;
                if (!this.hasAttribute(attr)) return false;
                if (!op) return true;
                const actual = this.getAttribute(attr);
                if (op === "=") return actual === val;
                if (op === "^=") return actual.startsWith(val);
                if (op === "$=") return actual.endsWith(val);
                return false;
            }
            if (part.startsWith(".")) return this.classList.contains(part.slice(1));
            if (part.startsWith("#")) return this.id === part.slice(1);
            return this.tagName === part.toUpperCase();
        });
    }

    closest(selector) {
        let cur = this;
        while (cur) {
            if (cur.matches(selector)) return cur;
            cur = cur.parentElement;
        }
        return null;
    }

    querySelector(selector) {
        for (const child of this.children) {
            if (child.matches(selector)) return child;
            const nested = child.querySelector(selector);
            if (nested) return nested;
        }
        return null;
    }

    querySelectorAll(selector) {
        const res = [];
        const walk = (node) => {
            for (const child of node.children) {
                if (child.matches(selector)) res.push(child);
                walk(child);
            }
        };
        walk(this);
        return res;
    }
}

class MockDocument {
    constructor(root) {
        this.root = root;
    }
    createElement(tag) {
        return new MockElement(tag);
    }
    getElementById(id) {
        return this.root.querySelector(`#${id}`);
    }
    querySelector(sel) {
        if (this.root.matches(sel)) return this.root;
        return this.root.querySelector(sel);
    }
    querySelectorAll(sel) {
        const res = this.root.matches(sel) ? [this.root] : [];
        return res.concat(this.root.querySelectorAll(sel));
    }
}

function el(tag, attrs = {}, children = [], text = "") {
    const node = new MockElement(tag, attrs, text);
    for (const c of children) node.appendChild(c);
    return node;
}

// --- 1. NORMALIZATION & INVISIBLE CHARS ---
console.log("Running normalization tests...");
assert.strictEqual(cleanInvisibleChars("\u200bMetro\u00a0Boomin\uFEFF"), "Metro Boomin");
assert.strictEqual(normalizeString("Beyoncé"), "beyonce", "Beyoncé failed");
assert.strictEqual(normalizeString("Mötley Crüe"), "motley crue", "Mötley Crüe failed");
assert.strictEqual(normalizeString("Rosalía"), "rosalia", "Rosalía failed");
assert.strictEqual(normalizeString("Обійми"), "обійми", "Ukrainian Обійми failed");
assert.strictEqual(normalizeString("Ёлка"), "ёлка", "Russian Ёлка failed");
assert.strictEqual(normalizeString("夜に駆ける"), "夜に駆ける", "Japanese kanji failed");
console.log("✓ Normalization tests passed!");

// --- 2. BRACKET CLEANING ---
console.log("Running bracket cleaning tests...");
assert.strictEqual(cleanBrackets("Stan (feat. Dido)"), "Stan");
assert.strictEqual(cleanBrackets("In The End - 2020 Remaster"), "In The End");
assert.strictEqual(cleanBrackets("Part 1 - The Beginning"), "Part 1 - The Beginning", "Should not strip non-remaster titles");
assert.strictEqual(cleanBrackets("Song [Live at Wembley]"), "Song");
assert.strictEqual(cleanBrackets("Song (Acoustic Version)"), "Song");
console.log("✓ Bracket cleaning tests passed!");

// --- 3. ARTIST PARSING & COLLAB MATCHING ---
console.log("Running multi-artist collaboration & edge-case match tests...");
const spotifyItem = {
    metadata: {
        title: "Creepin' (with The Weeknd & 21 Savage)",
        artist_name: "Metro Boomin, The Weeknd, 21 Savage"
    },
    artists: [
        { name: "Metro Boomin" },
        { name: "The Weeknd" },
        { name: "21 Savage" }
    ]
};
const artistsList = parseSpotifyArtists(spotifyItem);
assert.deepStrictEqual(artistsList, ["Metro Boomin", "The Weeknd", "21 Savage"]);

// Preserves ampersand artist names like Above & Beyond
const duoArtists = parseSpotifyArtists({ metadata: { artist_name: "Above & Beyond" } });
assert.ok(duoArtists.includes("Above & Beyond"));

// Real user track from screenshot: SANTA LEFT A BODY by bleood
assert.strictEqual(
    isMatchingResult(
        { title: "SANTA LEFT A BODY", primary_artist: { name: "bleood" } },
        "SANTA LEFT A BODY",
        "bleood",
        ["bleood"]
    ),
    true
);

// Collab match
const geniusCandidate = {
    title: "Creepin'",
    primary_artist: { name: "Metro Boomin" },
    featured_artists: [{ name: "The Weeknd" }, { name: "21 Savage" }]
};
assert.strictEqual(
    isMatchingResult(geniusCandidate, spotifyItem.metadata.title, spotifyItem.metadata.artist_name, artistsList),
    true
);

// Co-primary artist (primary_artists / artist_names) match
const coPrimaryCandidate = {
    title: "CARNIVAL",
    primary_artist: { name: "¥$" },
    primary_artists: [{ name: "Ye" }, { name: "Ty Dolla $ign" }],
    artist_names: "¥$, Ye & Ty Dolla $ign (Ft. Playboi Carti & Rich The Kid)"
};
assert.strictEqual(
    isMatchingResult(coPrimaryCandidate, "CARNIVAL", "Ty Dolla $ign", ["¥$", "Ye", "Ty Dolla $ign"]),
    true
);

// Unrelated artist rejection
assert.strictEqual(
    isMatchingResult(
        { title: "Creepin'", primary_artist: { name: "Different Band" } },
        spotifyItem.metadata.title,
        spotifyItem.metadata.artist_name,
        artistsList
    ),
    false
);

// Remix rejection
assert.strictEqual(
    isMatchingResult(
        { title: "Creepin' (Remix)", primary_artist: { name: "Metro Boomin" } },
        "Creepin'",
        "Metro Boomin",
        ["Metro Boomin"]
    ),
    false,
    "Original song should not match remix"
);

// Short title / empty title / short artist false-positive guards
assert.strictEqual(
    isMatchingResult({ title: "No", primary_artist: { name: "Artist" } }, "Go", "Artist", ["Artist"]),
    false,
    "2-char title 'Go' must not fuzzy-match 'No'"
);
assert.strictEqual(
    isMatchingResult({ title: "Anything", primary_artist: { name: "Artist" } }, "???", "Artist", ["Artist"]),
    false,
    "Empty normalized title must not match via includes('')"
);
assert.strictEqual(
    isMatchingResult({ title: "Track", primary_artist: { name: "NF" } }, "Track", "Ye", ["Ye"]),
    false,
    "2-char artist 'Ye' must not fuzzy-match 'NF'"
);
assert.strictEqual(
    isMatchingResult({ title: "Track", primary_artist: { name: "Aphex Twin" } }, "Track", "X", ["X"]),
    false,
    "1-char artist 'X' must not match 'Aphex Twin'"
);
assert.strictEqual(
    isMatchingResult({ title: "Track", primary_artist: { name: "Ye & Ty Dolla $ign" } }, "Track", "Ye", ["Ye"]),
    true,
    "Short artist 'Ye' should match whole word in collab string"
);

// Russian ё/е equivalence
assert.strictEqual(
    isMatchingResult({ title: "Все равно", primary_artist: { name: "Ёлка" } }, "Всё равно", "Елка", ["Елка"]),
    true,
    "Russian ё and е should match"
);

// Genius translation rejection
assert.strictEqual(
    isMatchingResult(
        { title: "SANTA LEFT A BODY (Русский перевод)", primary_artist: { name: "Genius Russian Translations" } },
        "SANTA LEFT A BODY",
        "bleood",
        ["bleood"]
    ),
    false,
    "Genius Translations must be rejected"
);

// Best hit scoring: studio version beats live/slowed/acoustic
const best = selectBestMatch(
    [
        { result: { id: 1, title: "Bohemian Rhapsody (Live at Wembley)", primary_artist: { name: "Queen" } } },
        { result: { id: 2, title: "Bohemian Rhapsody (Slowed + Reverb)", primary_artist: { name: "Queen" } } },
        { result: { id: 3, title: "Bohemian Rhapsody", primary_artist: { name: "Queen" } } }
    ],
    "Bohemian Rhapsody",
    "Queen",
    ["Queen"]
);
assert.strictEqual(best.id, 3, "Studio hit should outscore live/slowed versions");
console.log("✓ Matching & scoring tests passed!");

// --- 4. PRODUCER EXTRACTION & REQUEST BUILDING ---
console.log("Running producer extraction & request builder tests...");
assert.deepStrictEqual(
    extractProducers({
        producer_artists: [{ name: "\u200baquasocks" }, { name: "Aquasocks" }, { name: "Metro\u00a0Boomin" }]
    }),
    ["aquasocks", "Metro Boomin"]
);
assert.deepStrictEqual(
    extractProducers({
        producer_artists: [],
        custom_performances: [
            { label: "Executive Producer", artists: [{ name: "Exec Guy" }] },
            { label: "Co-Producer", artists: [{ name: "Real Beatmaker" }] }
        ]
    }),
    ["Real Beatmaker"],
    "Should prefer core producer credits over executive producer"
);

// Proxy request must include Authorization header for BOTH /search and /songs/:id AND strip trailing slash
const directSearch = buildGeniusRequest("/search?q=test", "tok 123", "");
assert.strictEqual(directSearch.url, "https://api.genius.com/search?q=test&access_token=tok%20123");
assert.strictEqual(directSearch.opts.headers, undefined);

const proxySong = buildGeniusRequest("/songs/42", "my_token", "https://my-proxy.example///");
assert.strictEqual(proxySong.url, "https://my-proxy.example/songs/42");
assert.deepStrictEqual(proxySong.opts.headers, { Authorization: "Bearer my_token" });
console.log("✓ Producer extraction & request builder tests passed!");

// --- 5. DOM TESTS: SPOTIFY 1.3.8 NOW-PLAYING-WIDGET-V2 ---
console.log("Running Spotify 1.3.8 now-playing-widget-v2 DOM tests...");
function buildSpotify138DOM({ includeByline = true, includeQuality = false, includeSidebarNPV = true } = {}) {
    const titleNode = el("div", { class: "T5aLewckz4uaWaJwdczO" }, [
        el("span", {}, [el("a", {}, [el("span", { dir: "auto" }, [], "SANTA LEFT A BODY")])])
    ]);
    const bylineInner = includeByline
        ? [el("span", { "data-testid": "now-playing-widget-v2-byline" }, [el("a", {}, [], "bleood")])]
        : [];
    const bylineRow = el("div", { class: "MdpEIIPSdQ14YI4goobR" }, [
        el("div", { class: "kzghwW7tR2U7ZIsYPbSi" }, [
            el("div", { class: "T5aLewckz4uaWaJwdczO" }, bylineInner)
        ])
    ]);
    const infoChildren = [titleNode, bylineRow];
    if (includeQuality) {
        infoChildren.push(
            el("div", { class: "vgqUSzQ01o_m1gQ0aSBg" }, [
                el("span", { "data-testid": "context-item-info-quality" }, [], "Lossless")
            ])
        );
    }
    const contextInfo = el("div", { class: "Lbox8s5ddUwuftPuCGyx" }, infoChildren);
    const widgetV2 = el("div", { "data-testid": "now-playing-widget-v2", class: "xuYQehnmFtvYl0xKzC6D" }, [
        el("div", { "data-testid": "cover-art-container", class: "KV63eJ1zGaIa5XagjJrQ" }),
        contextInfo,
        el("div", { class: "mwEYM4RdKZPixpS8uzJf" })
    ]);
    const playbar = el("aside", { "data-testid": "now-playing-bar", class: "TDRmHQO0LVotUz4Mzi2d" }, [
        el("div", { class: "dhrE1Mg11rVzWEJ5Xy84" }, [
            el("div", { class: "GT3btISbKLXrhHILRLON" }, [el("div", {}, [widgetV2])])
        ])
    ]);

    const bodyChildren = [];
    // Put a Right Sidebar Now Playing View BEFORE playbar in DOM order to verify sidebar isolation!
    if (includeSidebarNPV) {
        bodyChildren.push(
            el("div", { class: "NowPlayingView" }, [
                el("div", { class: "main-trackInfo-container" }, [
                    el("div", { class: "main-trackInfo-name" }, [], "SANTA LEFT A BODY"),
                    el("div", { class: "main-trackInfo-artists" }, [], "bleood")
                ])
            ])
        );
    }
    bodyChildren.push(playbar);

    const body = el("body", {}, bodyChildren);
    return { doc: new MockDocument(body), playbar, contextInfo, titleNode, bylineRow };
}

{
    const { doc, contextInfo, titleNode, bylineRow } = buildSpotify138DOM({ includeQuality: true });
    assert.ok(findPlaybar(doc), "Should find [data-testid='now-playing-bar']");
    const resolved = resolveTrackInfoDOM(doc);
    assert.strictEqual(resolved.version, "v2");
    assert.strictEqual(resolved.container, contextInfo);
    assert.strictEqual(resolved.titleEl, titleNode);
    assert.strictEqual(resolved.artistEl, bylineRow);

    // Default placement (omitting 3rd arg) must be "below" (right after artist, before quality badge)
    assert.strictEqual(applyProducerDOM(doc, "(prod. by aquasocks)"), true);
    let prod = doc.getElementById(PRODUCER_EL_ID);
    assert.ok(prod);
    assert.strictEqual(prod.parentElement, contextInfo, "Must inject into playbar, NOT right sidebar");
    assert.strictEqual(contextInfo.children.indexOf(prod), 2, "Default (below): index 2 (after artist, before quality)");

    // Placement: between
    assert.strictEqual(applyProducerDOM(doc, "(prod. by aquasocks)", "between"), true);
    prod = doc.getElementById(PRODUCER_EL_ID);
    assert.ok(prod);
    assert.strictEqual(prod.parentElement, contextInfo, "Must inject into playbar, NOT right sidebar");
    assert.strictEqual(contextInfo.children.indexOf(prod), 1, "Between: index 1 (after title, before artist)");
    assert.strictEqual(prod.textContent, "(prod. by aquasocks)");
    assert.strictEqual(prod.title, "(prod. by aquasocks)");

    // Simulate React remounting titleNode right before bylineRow (which pushes prod above title!)
    titleNode.remove();
    const newTitleNode = el("div", { class: "T5aLewckz4uaWaJwdczO" }, [], "NEW SONG");
    contextInfo.insertBefore(newTitleNode, bylineRow);
    assert.strictEqual(contextInfo.children[0], prod, "Before recovery, React moved prod above title");
    applyProducerDOM(doc, "(prod. by aquasocks)", "between");
    assert.strictEqual(contextInfo.children[0], newTitleNode);
    assert.strictEqual(contextInfo.children[1], prod, "After recovery, prod is back between title and artist");
    assert.strictEqual(contextInfo.children[2], bylineRow);

    // Placement: above
    applyProducerDOM(doc, "(prod. by aquasocks)", "above");
    assert.strictEqual(contextInfo.children[0], prod, "Above: index 0");
    assert.strictEqual(contextInfo.children[1], newTitleNode);

    // Placement: below (before quality badge!)
    applyProducerDOM(doc, "(prod. by aquasocks)", "below");
    assert.strictEqual(contextInfo.children[0], newTitleNode);
    assert.strictEqual(contextInfo.children[1], bylineRow);
    assert.strictEqual(contextInfo.children[2], prod, "Below: index 2 (right after artist, before quality)");

    // Idempotent second call in below mode
    applyProducerDOM(doc, "(prod. by aquasocks)", "below");
    assert.strictEqual(contextInfo.children[2], prod);

    // Clear / remove
    applyProducerDOM(doc, "", "between");
    assert.strictEqual(doc.getElementById(PRODUCER_EL_ID), null);
}

// Spotify 1.3.8 without byline (e.g. local file with missing artist link)
{
    const { doc, contextInfo } = buildSpotify138DOM({ includeByline: false });
    const resolved = resolveTrackInfoDOM(doc);
    assert.strictEqual(resolved.version, "v2");
    assert.strictEqual(resolved.container, contextInfo);
    assert.strictEqual(applyProducerDOM(doc, "(prod. by test)", "between"), true);
    assert.strictEqual(doc.getElementById(PRODUCER_EL_ID).parentElement, contextInfo);
}

// --- 6. DOM TESTS: LEGACY CSS GRID .main-trackInfo-container ---
console.log("Running legacy CSS Grid DOM tests...");
{
    const titleEl = el("div", { class: "main-trackInfo-name" }, [el("a", {}, [], "Track")]);
    const artistEl = el("div", { class: "main-trackInfo-artists" }, [el("a", {}, [], "Artist")]);
    const trackInfo = el("div", { class: "main-trackInfo-container" }, [titleEl, artistEl]);
    const legacyPlaybar = el("div", { class: "main-nowPlayingBar-container" }, [
        el("div", { "data-testid": "now-playing-widget" }, [trackInfo])
    ]);
    const doc = new MockDocument(el("body", {}, [legacyPlaybar]));

    const resolved = resolveTrackInfoDOM(doc);
    assert.strictEqual(resolved.version, "legacy");
    assert.strictEqual(resolved.isGrid, true);

    applyProducerDOM(doc, "(prod. by Metro Boomin)", "above");
    assert.strictEqual(trackInfo.getAttribute("data-genius-placement"), "above");
    assert.strictEqual(trackInfo.children[0].id, PRODUCER_EL_ID);

    applyProducerDOM(doc, "(prod. by Metro Boomin)", "between");
    assert.strictEqual(trackInfo.getAttribute("data-genius-placement"), "between");
    assert.strictEqual(trackInfo.children[1].id, PRODUCER_EL_ID);

    applyProducerDOM(doc, "(prod. by Metro Boomin)", "below");
    assert.strictEqual(trackInfo.getAttribute("data-genius-placement"), "below");
    assert.strictEqual(trackInfo.children[2].id, PRODUCER_EL_ID);

    applyProducerDOM(doc, "", "below");
    assert.strictEqual(doc.getElementById(PRODUCER_EL_ID), null);
    assert.strictEqual(trackInfo.hasAttribute("data-genius-placement"), false);
}

console.log("✓ All matching, extraction, proxy, and DOM tests passed successfully!");

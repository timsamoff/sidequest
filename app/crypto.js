// Encrypts values before they sync and opens the ones that arrive; web only, like sync.js.
// A sealed value is "e1.<key id>.<iv>.<ciphertext>", tied to its guild, record, and field.

var SEAL = "e1";

function plain(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }

// The server needs these for guild rules, so they stay readable. A vault field only when it's empty.
function readable(coll, field, value) {
  if (field === "id") return true;
  if (coll !== "quests") return false;
  return field === "status" || field === "by" || (field === "vault" && value === null);
}

function toB64(bytes) {
  var s = "";
  // In slices, since one call can't take a brandmark's worth of arguments.
  for (var i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
  return window.btoa(s);
}

function fromB64(text) {
  var s = window.atob(text), out = new Uint8Array(s.length);
  for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function encode(v) { return new window.TextEncoder().encode(JSON.stringify(v)); }

function refuse() { return Promise.reject(new Error("sealed")); }

function sealValue(ring, place, value) {
  var iv = window.crypto.getRandomValues(new Uint8Array(12));
  var how = { name: "AES-GCM", iv: iv, additionalData: encode(place) };
  return window.crypto.subtle.encrypt(how, ring.keys[ring.current], encode(value)).then(function (out) {
    return [SEAL, ring.current, toB64(iv), toB64(new Uint8Array(out))].join(".");
  });
}

// Rejects anything unsealed, sealed with an unknown key, altered, or moved from where it was sealed.
function openValue(ring, place, text) {
  var parts = typeof text === "string" ? text.split(".") : [];
  if (parts.length !== 4 || parts[0] !== SEAL || !Object.prototype.hasOwnProperty.call(ring.keys, parts[1])) return refuse();
  return Promise.resolve().then(function () {
    var how = { name: "AES-GCM", iv: fromB64(parts[2]), additionalData: encode(place) };
    return window.crypto.subtle.decrypt(how, ring.keys[parts[1]], fromB64(parts[3]));
  }).then(function (out) { return JSON.parse(new window.TextDecoder().decode(out)); });
}

function eachKey(obj, fn) {
  return Promise.all(Object.keys(obj).map(function (k) {
    return Promise.resolve(fn(k, obj[k])).then(function (v) { return [k, v]; });
  })).then(function (pairs) { return Object.fromEntries(pairs); });
}

// One guild's encryption for createGuildSync(). `ring` is { current: key id, keys: { id: AES-GCM key } }.
export function guildCipher(guild, ring) {
  function codec(apply) {
    // Objects in the root keep their shape, because later changes address paths inside them.
    function tree(path, value) {
      if (!plain(value)) return apply(ring, [guild, null, null, path], value);
      return eachKey(value, function (k, v) { return tree(path.concat(k), v); });
    }
    function field(coll, id, name, value) {
      return readable(coll, name, value) ? value : apply(ring, [guild, coll, id, [name]], value);
    }
    function record(coll, rec) {
      if (!plain(rec)) return refuse();
      return eachKey(rec, function (name, v) { return field(coll, rec.id, name, v); });
    }
    function change(c) {
      var out = Object.assign({}, c);
      if (c.type === "create") {
        if (!c.record || c.record.id !== c.id) return refuse();
        return record(c.coll, c.record).then(function (r) { out.record = r; return out; });
      }
      if (c.type !== "set") return Promise.resolve(out);
      // A record field is sealed whole, and its ID never changes.
      if (c.coll != null && (!c.path || c.path.length !== 1 || c.path[0] === "id")) return refuse();
      var value = c.coll == null ? tree(c.path, c.value) : field(c.coll, c.id, c.path[0], c.value);
      return Promise.resolve(value).then(function (v) { out.value = v; return out; });
    }
    return { tree: tree, record: record, change: change };
  }
  var sealer = codec(sealValue), opener = codec(openValue);
  return {
    sealChange: sealer.change,
    openChange: opener.change,
    openSnapshot: function (root, colls) {
      if (!plain(root) || !plain(colls)) return refuse();
      return Promise.all([
        eachKey(root, function (k, v) { return opener.tree([k], v); }),
        eachKey(colls, function (coll, list) { return Promise.all(list.map(function (r) { return opener.record(coll, r); })); })
      ]).then(function (got) { return { root: got[0], colls: got[1] }; });
    }
  };
}

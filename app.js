(function () {
  function dark() {
    var t = document.documentElement.getAttribute("data-theme");
    if (t) return t === "dark";
    return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  }
  var btn = document.getElementById("themeBtn");
  if (!btn) return;
  function icon() {
    btn.textContent = dark() ? "\u2600" : "\u263E";
    btn.title = dark() ? "Byt till ljust l\u00e4ge" : "Byt till m\u00f6rkt l\u00e4ge";
  }
  btn.addEventListener("click", function () {
    var next = dark() ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem("jul-theme", next);
    } catch (e) {}
    icon();
  });
  icon();
})();
(function () {
  var COLORS = [
    "#b3362f",
    "#2f6b4f",
    "#2e6ea6",
    "#c07a1a",
    "#7b4fa0",
    "#18899a",
    "#a8466e",
    "#5d7a2a",
  ];
  var WD = ["sö", "må", "ti", "on", "to", "fr", "lö"],
    SH = ["fm", "em", "kv"],
    ML = ["frukost", "lunch", "middag"],
    DAY = 86400000;
  var ARR = ["förmiddag (före lunch)", "eftermiddag (före middag)", "kväll (efter middag)"];
  var DEP = ["förmiddag (efter frukost)", "eftermiddag (efter lunch)", "kväll (efter middag)"];
  var state = { items: [], families: [], meals: {} },
    filter = "",
    openId = null,
    supabaseClient = null,
    remoteReady = false,
    activeUserId = null,
    loadingUserId = null,
    stateChannel = null,
    pending = false;
  var $ = function (id) {
    return document.getElementById(id);
  };
  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  function h(tag, a, kids) {
    var e = document.createElement(tag);
    for (var k in a || {}) {
      if (k === "text") e.textContent = a[k];
      else if (k === "on") {
        for (var ev in a.on) e.addEventListener(ev, a.on[ev]);
      } else if (k === "style") e.style.cssText = a[k];
      else if (k in e && k !== "list") e[k] = a[k];
      else e.setAttribute(k, a[k]);
    }
    (kids || []).forEach(function (c) {
      e.appendChild(c);
    });
    return e;
  }
  function sel(opts, val, cb) {
    var e = h("select");
    opts.forEach(function (o) {
      e.appendChild(h("option", { value: o[0], text: o[1] }));
    });
    e.value = val;
    if (cb)
      e.addEventListener("change", function () {
        cb(e.value);
      });
    return e;
  }
  function I(id) {
    return (
      state.items.filter(function (x) {
        return x.id === id;
      })[0] || {}
    );
  }
  function F(id) {
    return (
      state.families.filter(function (x) {
        return x.id === id;
      })[0] || {}
    );
  }
  var base = null;
  function cl(x) {
    return JSON.parse(JSON.stringify(x));
  }
  function mergeList(R, L, B) {
    var r = {}, l = {}, b = {}, out = [], seen = {};
    R.forEach(function (x) { r[x.id] = x; });
    L.forEach(function (x) { l[x.id] = x; });
    B.forEach(function (x) { b[x.id] = x; });
    R.concat(L).forEach(function (x) {
      var id = x.id;
      if (seen[id]) return;
      seen[id] = 1;
      if (l[id]) {
        if (b[id] && JSON.stringify(l[id]) === JSON.stringify(b[id])) {
          if (r[id]) out.push(r[id]);
        } else out.push(l[id]);
      } else if (!b[id] && r[id]) out.push(r[id]);
    });
    return out;
  }
  function mergeMap(R, L, B) {
    R = R || {};
    L = L || {};
    B = B || {};
    var out = {},
      keys = {};
    Object.keys(R)
      .concat(Object.keys(L))
      .forEach(function (k) {
        keys[k] = 1;
      });
    Object.keys(keys).forEach(function (k) {
      var inL = k in L,
        inB = k in B,
        inR = k in R;
      if (inL) {
        if (inB && L[k] === B[k]) {
          if (inR) out[k] = R[k];
        } else out[k] = L[k];
      } else if (!inB && inR) out[k] = R[k];
    });
    return out;
  }
  function save() {
    try {
      localStorage.setItem("jul-state", JSON.stringify(state));
    } catch (e) {}
    if (!remoteReady) return;
    var mine = cl(state),
      bs = base || { items: [], families: [], meals: {} };
    supabaseClient
      .from("jul_state")
      .select("state")
      .eq("id", "julplanering")
      .maybeSingle()
      .then(function (r) {
        if (r.error) {
          $("status").textContent = "Kunde inte spara till den delade listan.";
          return;
        }
        var rem = norm(r.data ? cl(r.data.state) : {});
        var m = {
          items: mergeList(rem.items, mine.items, bs.items),
          families: mergeList(rem.families, mine.families, bs.families),
          meals: mergeMap(rem.meals, mine.meals, bs.meals),
        };
        base = cl(m);
        state = cl(m);
        return supabaseClient
          .from("jul_state")
          .upsert({ id: "julplanering", state: m, updated_at: new Date().toISOString() })
          .then(function (res) {
            if (res.error) $("status").textContent = "Kunde inte spara till den delade listan.";
            else softRender();
          });
      });
  }
  function norm(s) {
    s = s || {};
    var dirty = false;
    var it = Array.isArray(s.items) ? s.items : [];
    it.forEach(function (i) {
      if ("last" in i) {
        delete i.last;
        dirty = true;
      }
    });
    var fs = Array.isArray(s.families) ? s.families : [];
    fs.forEach(function (f) {
      if (f.fromPart == null) f.fromPart = 0;
      if (f.toPart == null) f.toPart = 2;
      if (f.adults == null) {
        f.adults = f.count || 0;
        f.kids = 0;
      }
      if (f.pets == null) f.pets = 0;
    });
    var ms = s.meals && typeof s.meals === "object" && !Array.isArray(s.meals) ? s.meals : {};
    return { items: it, families: fs, meals: ms, dirty: dirty };
  }
  function tab(n) {
    $("p1").hidden = n !== 1;
    $("p2").hidden = n !== 2;
    if ($("p3")) $("p3").hidden = n !== 3;
    $("t1").className = n === 1 ? "on" : "";
    $("t2").className = n === 2 ? "on" : "";
    if ($("t3")) $("t3").className = n === 3 ? "on" : "";
  }
  if ($("t3"))
    $("t3").onclick = function () {
      tab(3);
    };
  $("t1").onclick = function () {
    tab(1);
  };
  $("t2").onclick = function () {
    tab(2);
  };
  $("fFromP").replaceWith(
    sel(
      ARR.map(function (l, i) {
        return [i, l];
      }),
      1,
    ),
  );
  $("fToP").replaceWith(
    sel(
      DEP.map(function (l, i) {
        return [i, l];
      }),
      1,
    ),
  );
  var sels = document.querySelectorAll("#p2 .col select");
  sels[0].id = "fFromP";
  sels[1].id = "fToP";

  /* tid och måltider */
  function d2n(s) {
    var p = (s || "").split("-");
    return p.length === 3 ? Date.UTC(+p[0], +p[1] - 1, +p[2]) : NaN;
  }
  function fmt(n) {
    var d = new Date(n);
    return WD[d.getUTCDay()] + " " + d.getUTCDate() + "/" + (d.getUTCMonth() + 1);
  }
  function fams() {
    return state.families.filter(function (f) {
      return !isNaN(d2n(f.from)) && !isNaN(d2n(f.to));
    });
  }
  function arrOK(s, p) {
    return s === 0 ? false : s === 1 ? p === 0 : p <= 1;
  }
  function depOK(s, p) {
    return s === 0 ? true : s === 1 ? p >= 1 : p >= 2;
  }
  function here(f, n) {
    return n >= d2n(f.from) && n <= d2n(f.to);
  }
  function atMeal(f, n, s) {
    var a = d2n(f.from),
      b = d2n(f.to);
    return (
      (n > a || (n === a && arrOK(s, +f.fromPart))) && (n < b || (n === b && depOK(s, +f.toPart)))
    );
  }
  function people(n) {
    var s = 0;
    fams().forEach(function (f) {
      if (here(f, n)) s += f.count;
    });
    return s;
  }
  function mealPeople(n, s) {
    var t = 0;
    fams().forEach(function (f) {
      if (atMeal(f, n, s)) t += f.count;
    });
    return t;
  }
  function range() {
    var fs = fams();
    if (!fs.length) return [];
    var min = Math.min.apply(
        null,
        fs.map(function (f) {
          return d2n(f.from);
        }),
      ),
      max = Math.max.apply(
        null,
        fs.map(function (f) {
          return d2n(f.to);
        }),
      );
    if ((max - min) / DAY > 40) max = min + 40 * DAY;
    var d = [];
    for (var n = min; n <= max; n += DAY) d.push(n);
    return d;
  }

  /* inköp */
  var editId = null;
  var sortAZ = true;
  try {
    if (localStorage.getItem("jul-sort") === "own") sortAZ = false;
  } catch (e) {}
  var PRESETS = ["Frukost", "Lunch", "Middag", "Fika", "Dryck", "Övrigt"];
  function fillCats(want) {
    var s = $("iCat"),
      cur = want !== undefined ? want : s.value,
      seen = [];
    s.textContent = "";
    function add(v, t) {
      s.appendChild(h("option", { value: v, text: t }));
    }
    add("", "Typ av måltid");
    state.items.forEach(function (i) {
      if (i.cat && seen.indexOf(i.cat) < 0) seen.push(i.cat);
    });
    PRESETS.forEach(function (p) {
      if (seen.indexOf(p) < 0) seen.push(p);
    });
    slotCats().forEach(function (c) {
      if (seen.indexOf(c) < 0) seen.push(c);
    });
    seen.forEach(function (c) {
      add(c, c);
    });
    add("__new", "+ Ny typ…");
    s.value = cur === "" || cur === "__new" || seen.indexOf(cur) >= 0 ? cur : "";
    $("iCatNew").hidden = s.value !== "__new";
  }
  $("iCat").addEventListener("change", function () {
    var n = $("iCatNew");
    n.hidden = this.value !== "__new";
    if (!n.hidden) n.focus();
  });
  $("iAdd").onclick = function () {
    var w = $("iWhat").value.trim();
    if (!w) return;
    var c = $("iCat").value === "__new" ? $("iCatNew").value.trim() : $("iCat").value;
    state.items.push({
      id: uid(),
      what: w,
      buyer: $("iBuyer").value.trim(),
      cat: c,
      tag: $("iTag").value.trim(),
      qty: $("iQty").value.trim(),
      unit: $("iUnit").value.trim(),
      done: false,
    });
    $("iWhat").value = "";
    $("iQty").value = "";
    $("iUnit").value = "";
    $("iCatNew").value = "";
    $("iTag").value = "";
    save();
    fillCats(c);
    renderItems();
  };
  function need(i) {
    if (!i.meal || !(i.per > 0)) return "";
    var P, lab;
    if (i.meal === "max") {
      P = 0;
      range().forEach(function (n) {
        P = Math.max(P, people(n));
      });
      lab = "som mest " + P + " pers";
    } else {
      var p = i.meal.split(":"),
        n = +p[0],
        s = +p[1];
      P = mealPeople(n, s);
      lab = ML[s] + " " + fmt(n) + ", " + P + " pers";
    }
    if (!P) return "Inga personer anmälda för vald måltid";
    var x = Math.round(i.per * P * 10) / 10;
    return "Behövs: " + x.toLocaleString("sv-SE") + " " + (i.unit || "") + " (" + lab + ")";
  }
  function editor(i) {
    var o = [
      ["", "Välj måltid"],
      ["max", "Alla på en gång (som mest)"],
    ];
    range().forEach(function (n) {
      for (var s = 0; s < 3; s++)
        o.push([n + ":" + s, fmt(n) + " " + ML[s] + " (" + mealPeople(n, s) + " pers)"]);
    });
    var m = sel(o, i.meal || "", function (v) {
      I(i.id).meal = v;
      save();
      renderItems();
    });
    var per = h("input", {
      value: i.per > 0 ? String(i.per).replace(".", ",") : "",
      placeholder: "Mängd per person",
      inputMode: "decimal",
      on: {
        change: function () {
          var v = parseFloat(per.value.replace(",", "."));
          I(i.id).per = v > 0 ? v : 0;
          save();
        },
      },
    });
    var u = h("input", {
      value: i.unit || "",
      placeholder: "Enhet: kg, st, l",
      on: {
        change: function () {
          I(i.id).unit = u.value.trim();
          save();
        },
      },
    });
    var ok = h("button", {
      className: "btn",
      text: "Klar",
      on: {
        click: function () {
          openId = null;
          renderItems();
        },
      },
    });
    return h("div", { className: "ed" }, [
      h("div", {
        className: "meta",
        text: "Välj måltid och hur mycket varje person äter, t.ex. 0,25 kg potatis. Då räknas mängden ut från antalet som är där.",
        style: "margin-bottom:8px",
      }),
      h("div", { className: "row" }, [m, per, u, ok]),
    ]);
  }
  function catPeople(c) {
    var m = c.match(/(\d{1,2})\/(\d{1,2})/);
    if (!m) return "";
    var s = /frukost/i.test(c) ? 0 : /lunch/i.test(c) ? 1 : /middag/i.test(c) ? 2 : -1,
      day = null;
    range().forEach(function (n) {
      var d = new Date(n);
      if (d.getUTCDate() === +m[1] && d.getUTCMonth() + 1 === +m[2]) day = n;
    });
    if (day === null) return " · ingen anmäld ännu";
    var note = day !== null && s >= 0 ? (state.meals || {})[slotKey(day, s)] : "";
    return " · " + (s < 0 ? people(day) : mealPeople(day, s)) + " personer" + (note ? " · " + note : "");
  }
  function tagHue(t) {
    var n = 0;
    for (var k = 0; k < t.length; k++) n = (n * 31 + t.charCodeAt(k)) % 360;
    return n;
  }
  function itemEditor(i) {
    var cats = [];
    state.items.forEach(function (x) {
      if (x.cat && cats.indexOf(x.cat) < 0) cats.push(x.cat);
    });
    PRESETS.forEach(function (c) {
      if (cats.indexOf(c) < 0) cats.push(c);
    });
    slotCats().forEach(function (c) {
      if (cats.indexOf(c) < 0) cats.push(c);
    });
    var opts = [["", "Ingen typ"]].concat(
      cats.map(function (c) {
        return [c, c];
      }),
    );
    var name = h("input", {
      value: i.what,
      placeholder: "Namn",
      on: {
        change: function () {
          var v = name.value.trim();
          if (v) {
            I(i.id).what = v;
            save();
            renderItems();
          }
        },
      },
    });
    var cat = sel(opts, i.cat || "", function (v) {
      I(i.id).cat = v;
      save();
      renderItems();
    });
    var tag = h("input", {
      value: i.tag || "",
      placeholder: "Etikett, t.ex. Janssons",
      list: "tags",
      on: {
        change: function () {
          I(i.id).tag = tag.value.trim();
          save();
          renderItems();
        },
      },
    });
    var ok = h("button", {
      className: "btn",
      text: "Klar",
      on: {
        click: function () {
          editId = null;
          renderItems();
        },
      },
    });
    return h("div", { className: "ed" }, [
      h("div", { className: "row" }, [name, cat, tag, ok]),
    ]);
  }
  function renderItems() {
    var buyers = [];
    state.items.forEach(function (i) {
      if (i.buyer && buyers.indexOf(i.buyer) < 0) buyers.push(i.buyer);
    });
    if (filter && filter !== "__none" && buyers.indexOf(filter) < 0) filter = "";
    var chips = $("chips");
    chips.textContent = "";
    var dl = $("buyers");
    dl.textContent = "";
    buyers.forEach(function (b) {
      dl.appendChild(h("option", { value: b }));
    });
    fillCats();
    if (state.items.length) {
      chips.appendChild(
        h("button", {
          className: "chip" + (filter === "" ? " on" : ""),
          text: "Alla (" + state.items.length + ")",
          on: {
            click: function () {
              filter = "";
              renderItems();
            },
          },
        }),
      );
      var nn = state.items.filter(function (i) {
        return !i.buyer;
      }).length;
      if (nn)
        chips.appendChild(
          h("button", {
            className: "chip" + (filter === "__none" ? " on" : ""),
            text: "Ej tilldelat (" + nn + ")",
            on: {
              click: function () {
                filter = "__none";
                renderItems();
              },
            },
          }),
        );
      buyers.forEach(function (b) {
        var n = state.items.filter(function (i) {
          return i.buyer === b;
        }).length;
        chips.appendChild(
          h("button", {
            className: "chip" + (filter === b ? " on" : ""),
            text: b + " (" + n + ")",
            on: {
              click: function () {
                filter = b;
                renderItems();
              },
            },
          }),
        );
      });
    }
    if (state.items.length)
      chips.appendChild(
        h("button", {
          className: "chip",
          text: sortAZ ? "Sortering: A\u2013\u00d6" : "Sortering: egen ordning",
          on: {
            click: function () {
              sortAZ = !sortAZ;
              try {
                localStorage.setItem("jul-sort", sortAZ ? "az" : "own");
              } catch (e) {}
              renderItems();
            },
          },
        }),
      );
    var tl = $("tags"),
      tg = [];
    tl.textContent = "";
    state.items.forEach(function (i) {
      if (i.tag && tg.indexOf(i.tag) < 0) {
        tg.push(i.tag);
        tl.appendChild(h("option", { value: i.tag }));
      }
    });
    var list = $("list");
    list.textContent = "";
    var shown = state.items.filter(function (i) {
      return !filter || (filter === "__none" ? !i.buyer : i.buyer === filter);
    });
    var order = [];
    state.items.forEach(function (i) {
      var c = i.cat || "";
      if (order.indexOf(c) < 0) order.push(c);
    });
    function sk(i) {
      return (i.tag || i.what || "") + "|" + (i.what || "");
    }
    shown = shown.slice().sort(function (a, b) {
      var d = order.indexOf(a.cat || "") - order.indexOf(b.cat || "");
      if (d || !sortAZ) return d;
      return sk(a).localeCompare(sk(b), "sv", { sensitivity: "base" });
    });
    if (!shown.length) {
      list.appendChild(
        h("div", {
          className: "empty",
          text: state.items.length ? "Inget här." : "Listan är tom. Lägg till första saken ovan.",
        }),
      );
      return;
    }
    var lastCat = null;
    shown.forEach(function (i) {
      if ((i.cat || "") !== lastCat) {
        lastCat = i.cat || "";
        if (lastCat)
          list.appendChild(
            h("div", { className: "cat" }, [
              document.createTextNode(lastCat),
              h("span", { className: "catn", text: catPeople(lastCat) }),
            ]),
          );
      }
      var cb = h("input", {
        type: "checkbox",
        checked: !!i.done,
        on: {
          change: function () {
            I(i.id).done = cb.checked;
            save();
            renderItems();
          },
        },
      });
      var t = h("div", { className: "t" }, [h("b", { text: i.what })]);
      if (i.tag)
        t.appendChild(
          h("span", { className: "tag", text: i.tag, style: "--h:" + tagHue(i.tag) }),
        );
      var qty = h("input", {
        className: "qty",
        value: i.qty || "",
        placeholder: "Mängd",
        inputMode: "decimal",
        on: {
          change: function () {
            I(i.id).qty = qty.value.trim();
            save();
          },
        },
      });
      var un = h("input", {
        className: "unit",
        value: i.unit || "",
        placeholder: "Enhet",
        list: "units",
        on: {
          change: function () {
            I(i.id).unit = un.value.trim();
            save();
          },
        },
      });
      var by = h("input", {
        className: "by",
        value: i.buyer || "",
        placeholder: "Vem köper?",
        list: "buyers",
        on: {
          change: function () {
            I(i.id).buyer = by.value.trim();
            save();
            renderItems();
          },
        },
      });
      var del = h("button", {
        className: "btn x",
        text: "×",
        "aria-label": "Ta bort",
        on: {
          click: function () {
            state.items = state.items.filter(function (x) {
              return x.id !== i.id;
            });
            save();
            renderItems();
          },
        },
      });
      var edit = h("button", {
        className: "btn x",
        text: "\u270E",
        "aria-label": "\u00c4ndra",
        on: {
          click: function () {
            editId = editId === i.id ? null : i.id;
            renderItems();
          },
        },
      });
      var row = h("div", { className: "item" + (i.done ? " done" : "") }, [
        cb,
        t,
        h("div", { className: "ctl" }, [qty, un, by, edit, del]),
      ]);
      if (editId === i.id) row.appendChild(itemEditor(i));
      list.appendChild(row);
    });
  }

  /* vilka kommer */
  function renderWho() {
    var w = $("who");
    w.textContent = "";
    var days = range();
    if (!days.length) {
      w.appendChild(
        h("div", {
          className: "meta",
          text: "Ingen har anmält sig ännu. Lägg till familjer under Vem är i huset?",
        }),
      );
      return;
    }
    var tb = h("table", { className: "w" });
    tb.appendChild(
      h(
        "tr",
        {},
        ["Dag", "Pers", "Frukost", "Lunch", "Middag"].map(function (x, k) {
          return h("th", { text: x, style: k ? "" : "text-align:left" });
        }),
      ),
    );
    days.forEach(function (n) {
      var names = fams()
        .filter(function (f) {
          return here(f, n);
        })
        .map(function (f) {
          var x =
            f.name +
            " (" +
            (f.adults | 0) +
            " vuxna, " +
            (f.kids | 0) +
            " barn" +
            (f.pets > 0 ? ", " + f.pets + " djur" : "") +
            ")";
          if (n === d2n(f.from)) x += ", kommer " + SH[+f.fromPart];
          if (n === d2n(f.to)) x += ", åker " + SH[+f.toPart];
          return x;
        });
      var c = h("td", {}, [
        document.createTextNode(fmt(n)),
        h("small", { text: names.join(" · ") }),
      ]);
      var tr = h("tr", {}, [
        c,
        h("td", { text: String(people(n)), style: "font-weight:700" }),
        h("td", { text: String(mealPeople(n, 0)) }),
        h("td", { text: String(mealPeople(n, 1)) }),
        h("td", { text: String(mealPeople(n, 2)) }),
      ]);
      tb.appendChild(tr);
    });
    w.appendChild(tb);
  }

  /* närvaro */
  $("fAdd").onclick = function () {
    var name = $("fName").value.trim(),
      ad = parseInt($("fAd").value, 10) || 0,
      kd = parseInt($("fKid").value, 10) || 0,
      pt = parseInt($("fPet").value, 10) || 0,
      c = ad + kd,
      a = $("fFrom").value,
      b = $("fTo").value,
      ap = +$("fFromP").value,
      bp = +$("fToP").value;
    if (
      !name ||
      !(c > 0) ||
      isNaN(d2n(a)) ||
      isNaN(d2n(b)) ||
      d2n(b) < d2n(a) ||
      (a === b && bp < ap)
    )
      return;
    state.families.push({
      id: uid(),
      name: name,
      count: c,
      adults: ad,
      kids: kd,
      pets: pt,
      from: a,
      fromPart: ap,
      to: b,
      toPart: bp,
      color: COLORS[state.families.length % COLORS.length],
    });
    $("fName").value = "";
    $("fAd").value = "";
    $("fKid").value = "";
    $("fPet").value = "";
    save();
    renderAll();
  };
  function renderFams() {
    var fs = fams(),
      g = $("grid"),
      sm = $("sum"),
      fl = $("fams");
    g.textContent = "";
    sm.textContent = "";
    fl.textContent = "";
    if (!fs.length) {
      g.appendChild(
        h("div", {
          className: "empty",
          text: "Ingen har anmält sig ännu. Lägg till en familj ovan.",
        }),
      );
      return;
    }
    var days = range(),
      tbl = h("table"),
      hr = h("tr", {}, [h("th")]);
    days.forEach(function (n) {
      hr.appendChild(h("th", { text: fmt(n) }));
    });
    tbl.appendChild(hr);
    fs.forEach(function (f) {
      var tr = h("tr", {}, [h("td", { text: f.name })]);
      days.forEach(function (n) {
        var inn = here(f, n),
          td = h("td", { className: inn ? "in" : "", text: inn ? String(f.count) : "" });
        if (inn) {
          td.style.background = f.color;
          if (n === d2n(f.from)) td.appendChild(h("small", { text: "kommer " + SH[+f.fromPart] }));
          else if (n === d2n(f.to)) td.appendChild(h("small", { text: "åker " + SH[+f.toPart] }));
        }
        tr.appendChild(td);
      });
      tbl.appendChild(tr);
    });
    var tot = h("tr", { className: "tot" }, [h("td", { text: "Totalt" })]);
    days.forEach(function (n) {
      var ad = 0,
        kd = 0,
        pt = 0;
      fs.forEach(function (f) {
        if (here(f, n)) {
          ad += f.adults | 0;
          kd += f.kids | 0;
          pt += f.pets | 0;
        }
      });
      tot.appendChild(h("td", { text: String(people(n)) }));
      sm.appendChild(
        h("span", {
          className: "chip",
          text:
            fmt(n) +
            ": " +
            people(n) +
            " pers (" +
            ad +
            " vuxna, " +
            kd +
            " barn)" +
            (pt ? " · " + pt + " djur" : ""),
        }),
      );
    });
    tbl.appendChild(tot);
    g.appendChild(tbl);
    fl.appendChild(
      h("div", {
        className: "meta",
        text: "Här ändrar du eller tar bort din familj. Allt sparas direkt.",
      }),
    );
    state.families.forEach(function (f) {
      function upd(k, v) {
        var x = F(f.id);
        x[k] = v;
        if (d2n(x.to) < d2n(x.from) || (x.from === x.to && +x.toPart < +x.fromPart)) {
          x[k] = f[k];
        }
        save();
        renderAll();
      }
      var nm = h("input", {
        value: f.name,
        style: "flex:2 1 140px",
        on: {
          change: function () {
            upd("name", nm.value.trim() || f.name);
          },
        },
      });
      function cnt(k, lab) {
        var e = h("input", {
          type: "number",
          min: 0,
          value: f[k] || 0,
          on: {
            change: function () {
              var v = parseInt(e.value, 10),
                x = F(f.id),
                old = x[k];
              x[k] = v >= 0 ? v : 0;
              x.count = (x.adults | 0) + (x.kids | 0);
              if (x.count < 1) {
                x[k] = old;
                x.count = (x.adults | 0) + (x.kids | 0);
              }
              save();
              renderAll();
            },
          },
        });
        return h("div", { className: "col" }, [h("label", { className: "lb", text: lab }), e]);
      }
      var cts = [cnt("adults", "Vuxna"), cnt("kids", "Barn"), cnt("pets", "Djur 🐾")];
      var a = h("input", {
        type: "date",
        value: f.from,
        on: {
          change: function () {
            if (!isNaN(d2n(a.value))) upd("from", a.value);
            else renderFams();
          },
        },
      });
      var ap = sel(
        ARR.map(function (l, i) {
          return [i, l];
        }),
        +f.fromPart,
        function (v) {
          upd("fromPart", +v);
        },
      );
      var b = h("input", {
        type: "date",
        value: f.to,
        on: {
          change: function () {
            if (!isNaN(d2n(b.value))) upd("to", b.value);
            else renderFams();
          },
        },
      });
      var bp = sel(
        DEP.map(function (l, i) {
          return [i, l];
        }),
        +f.toPart,
        function (v) {
          upd("toPart", +v);
        },
      );
      var dot = h("span", { className: "dot" });
      dot.style.background = f.color;
      var del = h("button", {
        className: "btn rm",
        text: "Ta bort",
        on: {
          click: function () {
            if (!del.dataset.arm) {
              del.dataset.arm = "1";
              del.textContent = "Säker? Tryck igen";
              setTimeout(function () {
                del.dataset.arm = "";
                del.textContent = "Ta bort";
              }, 4000);
              return;
            }
            state.families = state.families.filter(function (x) {
              return x.id !== f.id;
            });
            save();
            renderAll();
          },
        },
      });
      fl.appendChild(
        h("div", { className: "fam" }, [
          h("div", { className: "row", style: "flex-wrap:nowrap" }, [dot, nm, del]),
          h("div", { className: "row", style: "margin-top:8px" }, cts),
          h("div", { className: "row", style: "margin-top:6px" }, [
            h("span", { className: "meta", text: "Kommer" }),
            a,
            ap,
          ]),
          h("div", { className: "row", style: "margin-top:6px" }, [
            h("span", { className: "meta", text: "Åker" }),
            b,
            bp,
          ]),
        ]),
      );
    });
  }
  var MEALN = ["Frukost", "Lunch", "Middag"];
  function slotKey(n, s) {
    return new Date(n).toISOString().slice(0, 10) + ":" + s;
  }
  function slotCats() {
    var out = [];
    range().forEach(function (n) {
      var d = new Date(n),
        ds = d.getUTCDate() + "/" + (d.getUTCMonth() + 1);
      for (var s = 1; s < 3; s++) if (mealPeople(n, s) > 0) out.push(MEALN[s] + " " + ds);
    });
    return out;
  }
  function renderMeals() {
    var box = $("mealPlan");
    if (!box) return;
    box.textContent = "";
    var fInput = h("input", {
      value: (state.meals || {}).frukost || "",
      placeholder: "Vad äter vi till frukost? t.ex. Smörgås och gröt",
      on: {
        change: function () {
          var v = fInput.value.trim();
          if (!state.meals) state.meals = {};
          if (v) state.meals.frukost = v;
          else delete state.meals.frukost;
          save();
        },
      },
    });
    box.appendChild(
      h("div", { className: "card" }, [
        h("div", { className: "cat", text: "Frukost" }),
        h("div", { className: "mealrow" }, [
          h("div", { className: "mealname" }, [h("b", { text: "Alla dagar" })]),
          fInput,
        ]),
      ]),
    );
    var days = range();
    if (!days.length) {
      box.appendChild(
        h("div", {
          className: "empty",
          text: "Ingen har anmält sig ännu. Lägg till familjer under Vilka kommer? så dyker dagarna upp här.",
        }),
      );
      return;
    }
    days.forEach(function (n) {
      var card = h("div", { className: "card" }, [h("div", { className: "cat", text: fmt(n) })]);
      for (var s = 1; s < 3; s++) {
        (function (s) {
          var p = mealPeople(n, s);
          if (!p) return;
          var key = slotKey(n, s);
          var cur = (state.meals || {})[key] || "";
          var input = h("input", {
            value: cur,
            placeholder: "Vad blir det? t.ex. Rester",
            on: {
              change: function () {
                var v = input.value.trim();
                if (!state.meals) state.meals = {};
                if (v) state.meals[key] = v;
                else delete state.meals[key];
                save();
                renderItems();
                renderChips();
              },
            },
          });
          var rest = h("button", {
            className: "chip" + (cur === "Rester" ? " on" : ""),
            type: "button",
            text: "Rester",
            on: {
              click: function () {
                if (!state.meals) state.meals = {};
                if (cur === "Rester") delete state.meals[key];
                else state.meals[key] = "Rester";
                save();
                renderAll();
              },
            },
          });
          function renderChips() {}
          card.appendChild(
            h("div", { className: "mealrow" }, [
              h("div", { className: "mealname" }, [
                h("b", { text: MEALN[s] }),
                h("span", { className: "meta", text: p + " pers" }),
              ]),
              input,
              rest,
            ]),
          );
        })(s);
      }
      if (card.children.length > 1) box.appendChild(card);
    });
  }
  function renderAll() {
    fillCats();
    renderItems();
    renderFams();
    renderWho();
    renderMeals();
  }
  function softRender() {
    var a = document.activeElement;
    if (a && (a.tagName === "INPUT" || a.tagName === "SELECT")) pending = true;
    else renderAll();
  }
  document.addEventListener("focusout", function () {
    setTimeout(function () {
      var a = document.activeElement;
      if (pending && !(a && (a.tagName === "INPUT" || a.tagName === "SELECT"))) {
        pending = false;
        renderAll();
      }
    }, 150);
  });

  try {
    var raw = localStorage.getItem("jul-state");
    if (raw) {
      var r0 = norm(JSON.parse(raw));
      state = { items: r0.items, families: r0.families, meals: r0.meals };
    }
  } catch (e) {}

  var SUPABASE_URL = "https://jksgphuitvytmauthgig.supabase.co";
  var SUPABASE_PUBLISHABLE_KEY = "sb_publishable_Q8PsewOjyYPYiFwA3Omm1w_bFNcrNFX";

  function showSignedOut(message) {
    remoteReady = false;
    activeUserId = null;
    loadingUserId = null;
    if (stateChannel) {
      supabaseClient.removeChannel(stateChannel);
      stateChannel = null;
    }
    $("appContent").hidden = true;
    $("authGate").hidden = false;
    $("authMessage").textContent =
      message || "Skriv in familjekoden för att öppna listan.";
  }

  async function loadSharedState(userId) {
    if (activeUserId === userId && (remoteReady || loadingUserId === userId)) return;
    activeUserId = userId;
    loadingUserId = userId;
    remoteReady = false;
    $("authGate").hidden = true;
    $("appContent").hidden = false;
    $("status").textContent = "Hämtar den delade listan…";

    var result = await supabaseClient
      .from("jul_state")
      .select("state")
      .eq("id", "julplanering")
      .maybeSingle();
    if (result.error) {
      showSignedOut("Kunde inte läsa databasen. Kontrollera att SQL-inställningarna är gjorda.");
      return;
    }

    if (result.data) {
      var shared = norm(result.data.state);
      state = { items: shared.items, families: shared.families, meals: shared.meals };
      try {
        localStorage.setItem("jul-state", JSON.stringify(state));
      } catch (e) {}
    } else {
      var created = await supabaseClient
        .from("jul_state")
        .insert({ id: "julplanering", state: state });
      if (created.error) {
        showSignedOut("Kunde inte skapa listan i databasen. Kontrollera åtkomstreglerna.");
        return;
      }
    }

    remoteReady = true;
    loadingUserId = null;
    base = cl(state);
    renderAll();
    $("status").textContent = "Delad lista: ändringar sparas automatiskt";
    if (stateChannel) supabaseClient.removeChannel(stateChannel);
    stateChannel = supabaseClient
      .channel("julplanering-state")
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "jul_state", filter: "id=eq.julplanering" },
        function (payload) {
          if (!payload.new || !payload.new.state) return;
          var shared = norm(payload.new.state);
          state = { items: shared.items, families: shared.families, meals: shared.meals };
          base = cl(state);
          try {
            localStorage.setItem("jul-state", JSON.stringify(state));
          } catch (e) {}
          softRender();
        },
      )
      .subscribe();
  }

  var FAMILY_EMAIL = "julplanering@example.com";
  $("loginForm").addEventListener("submit", async function (event) {
    event.preventDefault();
    $("authMessage").textContent = "Öppnar…";
    var result = await supabaseClient.auth.signInWithPassword({
      email: FAMILY_EMAIL,
      password: $("loginPassword").value,
    });
    if (result.error) {
      console.error("Supabase inloggning:", result.error);
      $("authMessage").textContent = "Fel kod, försök igen.";
    } else {
      $("loginPassword").value = "";
      await loadSharedState(result.data.user.id);
    }
  });

  if (!window.supabase || !window.supabase.createClient) {
    showSignedOut("Kunde inte ladda Supabase-klienten. Kontrollera internetanslutningen.");
  } else {
    supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
    supabaseClient.auth.getSession().then(async function (result) {
      if (result.error) {
        showSignedOut("Kunde inte kontrollera inloggningen.");
        return;
      }
      if (result.data.session) {
        loadSharedState(result.data.session.user.id);
        return;
      }
      showSignedOut();
    });
    supabaseClient.auth.onAuthStateChange(function (event, session) {
      if (session) loadSharedState(session.user.id);
      else if (event === "SIGNED_OUT") showSignedOut("Skriv in familjekoden igen.");
    });
  }
})();

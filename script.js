// ---------- Address translation calculators (engine) ----------
const UNITS = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 };

const fmt = (n) => (Number.isInteger(n) ? n.toLocaleString("en-US") : String(+n.toPrecision(8)));
const lg = (n) => Math.log2(n);
const isExact = (n) => Math.abs(lg(n) - Math.round(lg(n))) < 1e-9;
const bitsOf = (n) => Math.ceil(lg(n) - 1e-9);
const note = (n) => (isExact(n) ? "" : " (not a power of 2, rounded up)");

function fmtSize(bytes) {
  const names = [["GB", UNITS.GB], ["MB", UNITS.MB], ["KB", UNITS.KB]];
  for (const [name, size] of names) {
    if (bytes >= size) return `${+(bytes / size).toFixed(2)} ${name} (${fmt(bytes)} bytes)`;
  }
  return `${fmt(bytes)} bytes`;
}

// 1. Address bits from counts of pages, page size and frames
function bitsFromCounts({ pages, pageSize, frames }) {
  if (!(pages > 0 && pageSize > 0)) return { error: "Enter the number of pages and the page size as positive numbers." };
  const pn = bitsOf(pages), off = bitsOf(pageSize);
  const steps = [
    `Page number bits = log2(${fmt(pages)}) = ${pn}${note(pages)}`,
    `Offset bits = log2(${fmt(pageSize)}) = ${off}${note(pageSize)}`,
    `Logical address bits = page number bits + offset bits = ${pn} + ${off} = ${pn + off}`,
    `Logical address space = ${fmt(pages)} pages × ${fmt(pageSize)} = ${fmt(pages * pageSize)} locations`,
  ];
  let answer = `Logical address: ${pn + off} bits`;
  let pbits = null;
  if (frames > 0) {
    const fb = bitsOf(frames);
    pbits = fb + off;
    steps.push(`Frame number bits = log2(${fmt(frames)}) = ${fb}${note(frames)}`);
    steps.push(`Physical address bits = frame number bits + offset bits = ${fb} + ${off} = ${pbits}`);
    steps.push(`Physical memory = ${fmt(frames)} frames × ${fmt(pageSize)} = ${fmt(frames * pageSize)} locations`);
    answer += ` · Physical address: ${pbits} bits`;
  }
  return { steps, answer, vals: { lbits: pn + off, pbits } };
}

// 2. Page table size
// pte: { mode: "auto" | "bytes" | "bits", value }
function pageTableSize({ vBits, physBytes, pageBytes, pteMode, pteValue }) {
  if (!(vBits > 0 && pageBytes > 0)) return { error: "Enter the virtual address bits and the page size." };
  const off = bitsOf(pageBytes);
  if (vBits <= off) return { error: "The virtual address must be longer than the offset (page size is too big)." };
  const pnBits = vBits - off;
  const entries = 2 ** pnBits;
  const steps = [
    `Offset bits = log2(page size) = log2(${fmt(pageBytes)}) = ${off}`,
    `Page number bits = virtual address bits − offset bits = ${vBits} − ${off} = ${pnBits}`,
    `Number of page table entries = 2^${pnBits} = ${fmt(entries)}`,
  ];
  let pteBytes;
  if (pteMode === "auto") {
    if (!(physBytes > 0)) return { error: "To work out the entry size automatically, enter the physical memory size." };
    const frames = physBytes / pageBytes;
    const fb = bitsOf(frames);
    pteBytes = Math.ceil(fb / 8);
    steps.push(`Number of frames = physical memory ÷ page size = ${fmt(physBytes)} ÷ ${fmt(pageBytes)} = ${fmt(frames)}`);
    steps.push(`Frame number bits = log2(${fmt(frames)}) = ${fb}`);
    steps.push(`Entry size = ${fb} bits, rounded up to whole bytes = ${pteBytes} byte(s)`);
  } else if (pteMode === "bits") {
    pteBytes = pteValue / 8;
    steps.push(`Entry size = ${fmt(pteValue)} bits ÷ 8 = ${fmt(pteBytes)} bytes`);
  } else {
    pteBytes = pteValue;
    steps.push(`Entry size = ${fmt(pteBytes)} bytes`);
  }
  if (!(pteBytes > 0)) return { error: "Enter a positive entry size." };
  const size = entries * pteBytes;
  steps.push(`Page table size = entries × entry size = ${fmt(entries)} × ${fmt(pteBytes)} = ${fmt(size)} bytes`);
  return { steps, answer: `Page table size = ${fmtSize(size)}`, vals: { size, entries, pteBytes } };
}

// 3. Translate one logical address with a page table
function translatePage({ addr, pageSize, table }) {
  if (!(pageSize > 0) || !(addr >= 0)) return { error: "Enter a logical address (0 or more) and a positive page size." };
  const p = Math.floor(addr / pageSize);
  const d = addr % pageSize;
  const steps = [
    `Page number = ⌊${fmt(addr)} ÷ ${fmt(pageSize)}⌋ = ${p}`,
    `Offset = ${fmt(addr)} mod ${fmt(pageSize)} = ${d}`,
  ];
  if (p >= table.length) {
    steps.push(`The page table has only ${table.length} entries (pages 0 to ${table.length - 1}), so page ${p} does not exist.`);
    return { steps, answer: "Invalid address: trap to the operating system (outside the process's address space)", vals: { ok: false } };
  }
  const frame = table[p];
  if (frame === null) {
    steps.push(`Page table entry for page ${p} is marked not in memory.`);
    return { steps, answer: `Page fault: page ${p} must be brought in from disk`, vals: { ok: false, fault: true } };
  }
  const phys = frame * pageSize + d;
  steps.push(`Page table: page ${p} → frame ${frame}`);
  steps.push(`Physical address = frame × page size + offset = ${frame} × ${fmt(pageSize)} + ${d} = ${fmt(phys)}`);
  return { steps, answer: `Physical address = ${fmt(phys)} (frame ${frame}, offset ${d})`, vals: { ok: true, phys } };
}

function parseFrames(text) {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  if (!parts.length) return { error: "Enter the page table as frame numbers, for example 5,2,7,1 (use - for a page not in memory)." };
  const table = [];
  for (const s of parts) {
    if (s === "-" || /^x$/i.test(s)) table.push(null);
    else if (/^\d+$/.test(s)) table.push(Number(s));
    else return { error: `"${s}" is not a frame number. Use numbers, or - for a page not in memory.` };
  }
  return { table };
}

// 4. Internal fragmentation
function internalFragmentation({ procSize, pageSize }) {
  if (!(procSize > 0 && pageSize > 0)) return { error: "Enter the process size and the page size." };
  const pages = Math.ceil(procSize / pageSize);
  const frag = pages * pageSize - procSize;
  return {
    steps: [
      `Pages needed = ⌈${fmt(procSize)} ÷ ${fmt(pageSize)}⌉ = ⌈${+(procSize / pageSize).toFixed(4)}⌉ = ${pages}`,
      `Memory allocated = ${pages} × ${fmt(pageSize)} = ${fmt(pages * pageSize)}`,
      `Internal fragmentation = allocated − process size = ${fmt(pages * pageSize)} − ${fmt(procSize)} = ${fmt(frag)}`,
    ],
    answer: `${pages} pages needed · internal fragmentation = ${fmt(frag)}`,
    vals: { pages, frag },
  };
}

// 5. Segmentation
function parsePairs(text, what) {
  const rows = [];
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split(/[\s,;:]+/).filter(Boolean);
    if (parts.length !== 2 || parts.some((x) => !/^\d+$/.test(x))) return { error: `Line ${i + 1} of ${what}: write two numbers separated by a comma, for example 2000,715.` };
    rows.push([Number(parts[0]), Number(parts[1])]);
  }
  if (!rows.length) return { error: `Enter at least one line in ${what}.` };
  return { rows };
}

function segmentTranslate(segText, reqText) {
  const seg = parsePairs(segText, "the segment table");
  if (seg.error) return seg;
  const req = parsePairs(reqText, "the logical addresses");
  if (req.error) return req;
  const results = req.rows.map(([s, d]) => {
    if (s >= seg.rows.length) return { s, d, ok: false, text: `Segment ${s} does not exist (table has segments 0 to ${seg.rows.length - 1}).`, result: "Trap: invalid segment" };
    const [base, limit] = seg.rows[s];
    if (d >= limit) return { s, d, ok: false, base, limit, text: `Offset ${d} ≥ limit ${limit}, so the address is outside the segment.`, result: "Trap: offset beyond limit" };
    return { s, d, ok: true, base, limit, phys: base + d, text: `Offset ${d} < limit ${limit}, so it is valid. Physical = base + offset = ${base} + ${d} = ${base + d}.`, result: String(base + d) };
  });
  return { segments: seg.rows, results };
}

// 6. TLB effective access time
function parseHit(text) {
  const t = String(text).trim();
  if (!t) return NaN;
  let v = parseFloat(t.replace("%", ""));
  if (isNaN(v)) return NaN;
  if (t.includes("%") || v > 1) v /= 100;
  return v;
}

function tlbEat({ t, m, h, levels = 1, mode = "eat", target, unit = "ns" }) {
  if (!(t >= 0 && m > 0)) return { error: "Enter the TLB search time and the memory access time." };
  const hit = t + m;
  const miss = t + (levels + 1) * m;
  const steps = [
    `Hit time = TLB search + one memory access = ${fmt(t)} + ${fmt(m)} = ${fmt(hit)} ${unit}`,
    `Miss time = TLB search + ${levels} page table access${levels > 1 ? "es" : ""} + data access = ${fmt(t)} + ${levels + 1} × ${fmt(m)} = ${fmt(miss)} ${unit}`,
  ];
  if (mode === "findh") {
    if (!(target > 0)) return { error: "Enter the target effective access time." };
    const hr = (miss - target) / (miss - hit);
    steps.push(`EAT = h × hit + (1 − h) × miss, so h = (miss − EAT) ÷ (miss − hit)`);
    steps.push(`h = (${fmt(miss)} − ${fmt(target)}) ÷ (${fmt(miss)} − ${fmt(hit)}) = ${+hr.toFixed(6)}`);
    if (hr > 1 + 1e-9) return { steps, answer: `Not possible: even a 100% hit ratio gives ${fmt(hit)} ${unit}, which is above the target.` };
    if (hr < -1e-9) return { steps, answer: `The target is above the worst case (${fmt(miss)} ${unit}), so any hit ratio meets it.` };
    return { steps, answer: `Required hit ratio = ${+(hr * 100).toFixed(4)}% (${+hr.toFixed(6)})`, vals: { h: hr } };
  }
  if (!(h >= 0 && h <= 1)) return { error: "Enter a hit ratio between 0 and 1 (or a percentage such as 80%)." };
  const eat = h * hit + (1 - h) * miss;
  steps.push(`EAT = h × hit + (1 − h) × miss = ${+h.toFixed(6)} × ${fmt(hit)} + ${+(1 - h).toFixed(6)} × ${fmt(miss)}`);
  steps.push(`EAT = ${+(h * hit).toFixed(6)} + ${+((1 - h) * miss).toFixed(6)} = ${+eat.toFixed(6)} ${unit}`);
  return { steps, answer: `Effective access time = ${+eat.toFixed(6)} ${unit}`, vals: { eat } };
}

// 7. Demand paging effective access time (times in ns)
function parseProb(text) {
  const t = String(text).trim().toLowerCase();
  let m = t.match(/^([\d.]+)\s*(?:\/|in|per|out of)\s*([\d.,]+)$/);
  if (m) return parseFloat(m[1]) / parseFloat(m[2].replace(/,/g, ""));
  const v = parseFloat(t.replace("%", ""));
  if (isNaN(v)) return NaN;
  return t.includes("%") ? v / 100 : v;
}

function demandPaging({ m, S, p, degr }) {
  if (!(m > 0 && S > m)) return { error: "Enter a memory access time and a larger page-fault service time." };
  if (!(p >= 0 && p <= 1)) return { error: "Enter the page-fault probability, for example 1/2000 or 0.0005." };
  const eat = (1 - p) * m + p * S;
  const steps = [
    `EAT = (1 − p) × memory time + p × fault service time`,
    `EAT = (1 − ${+p.toPrecision(6)}) × ${fmt(m)} + ${+p.toPrecision(6)} × ${fmt(S)} = ${+eat.toFixed(4)} ns`,
    `Slowdown factor = EAT ÷ memory time = ${+eat.toFixed(4)} ÷ ${fmt(m)} = ${+(eat / m).toFixed(4)}`,
  ];
  let answer = `EAT = ${+eat.toFixed(4)} ns · slowdown ${+(eat / m).toFixed(2)}×`;
  if (degr > 0) {
    const pmax = ((degr / 100) * m) / (S - m);
    steps.push(`For less than ${degr}% degradation: EAT < ${+(m * (1 + degr / 100)).toFixed(4)} ns`);
    steps.push(`m + p × (S − m) < ${+(m * (1 + degr / 100)).toFixed(4)}, so p < ${degr / 100} × ${fmt(m)} ÷ (${fmt(S)} − ${fmt(m)}) = ${pmax.toExponential(4)}`);
    answer += ` · fault rate must stay below ${pmax.toExponential(3)} (about 1 fault per ${fmt(Math.round(1 / pmax))} accesses)`;
  }
  return { steps, answer, vals: { eat, slowdown: eat / m } };
}

// Reverse problem: find the virtual address length from the page table size
function virtualBitsFromTable({ pageBytes, physBits, extraBits, maxTableBytes }) {
  const off = bitsOf(pageBytes);
  const fb = physBits - off;
  const pteBits = fb + extraBits;
  const pteBytes = Math.ceil(pteBits / 8);
  const entries = maxTableBytes / pteBytes;
  const pn = Math.round(lg(entries));
  return {
    steps: [
      `Offset bits = log2(${fmt(pageBytes)}) = ${off}`,
      `Frame number bits = physical address bits − offset bits = ${physBits} − ${off} = ${fb}`,
      `Entry size = frame bits + extra bits = ${fb} + ${extraBits} = ${pteBits} bits = ${pteBytes} bytes`,
      `Number of entries = ${fmt(maxTableBytes)} ÷ ${pteBytes} = ${fmt(entries)} = 2^${pn}`,
      `Virtual address bits = page number bits + offset bits = ${pn} + ${off} = ${pn + off}`,
    ],
    answer: `Virtual address length = ${pn + off} bits`,
    vals: { vbits: pn + off },
  };
}

// ---------- Solved questions from the course plan ----------
const PRACTICE = [
  {
    src: "ISA-2 · Q2a (6 marks)",
    q: "A logical address space of 64 pages of 2048 words each is mapped onto a physical memory of 32 frames. (i) Bits in the logical address? (ii) Bits in the physical address? (iii) Length of the page table if each entry is 4 bytes?",
    run: () => {
      const r = bitsFromCounts({ pages: 64, pageSize: 2048, frames: 32 });
      r.steps.push("Page table length = number of pages × entry size = 64 × 4 = 256 bytes (64 entries)");
      r.answer += " · Page table: 64 entries = 256 bytes";
      return r;
    },
  },
  {
    src: "ESA · Q6a (6 marks)",
    q: "A logical address space of 64 pages of 1,024 words each is mapped onto a physical memory of 32 frames. How many bits are in the logical address and in the physical address?",
    run: () => bitsFromCounts({ pages: 64, pageSize: 1024, frames: 32 }),
  },
  {
    src: "ESA · Q4c (8 marks)",
    q: "A process is 2068 bytes and the page size is 512 bytes. How many pages are needed and how much internal fragmentation occurs?",
    run: () => internalFragmentation({ procSize: 2068, pageSize: 512 }),
  },
  {
    src: "Review question 14",
    q: "A machine has 64 MB of physical memory and a 32-bit virtual address space. The page size is 4 KB. What is the approximate size of the page table? (16 MB / 8 MB / 2 MB / 24 MB)",
    run: () => pageTableSize({ vBits: 32, physBytes: 64 * UNITS.MB, pageBytes: 4 * UNITS.KB, pteMode: "auto" }),
  },
  {
    src: "GATE 2016",
    q: "A system has 40-bit virtual addressing and a page size of 16 KB. It uses a one-level page table per process, and each entry needs 48 bits. What is the size of the per-process page table in MB?",
    run: () => pageTableSize({ vBits: 40, physBytes: null, pageBytes: 16 * UNITS.KB, pteMode: "bits", pteValue: 48 }),
  },
  {
    src: "GATE · byte-addressable memory",
    q: "A system has byte-addressable memory, 32-bit logical addresses, a 4 KB page size and 4-byte page table entries. What is the page table size in MB?",
    run: () => pageTableSize({ vBits: 32, physBytes: null, pageBytes: 4 * UNITS.KB, pteMode: "bytes", pteValue: 4 }),
  },
  {
    src: "GATE 2015 (reverse problem)",
    q: "A system has 8 KB pages and a 32-bit physical address space. Each page table entry holds a valid bit, a dirty bit, three permission bits and the frame number. The maximum page table size is 24 MB. What is the length of the virtual address?",
    run: () => virtualBitsFromTable({ pageBytes: 8 * UNITS.KB, physBits: 32, extraBits: 5, maxTableBytes: 24 * UNITS.MB }),
  },
  {
    src: "ISA-2 · Q3a (6 marks)",
    q: "Segment table: segment 0 (base 2000, limit 715), 1 (5150, 25), 2 (220, 50), 3 (8250, 580). Find the physical addresses for (0,222), (1,10), (2,430) and (3,400).",
    seg: ["2000,715\n5150,25\n220,50\n8250,580", "0,222\n1,10\n2,430\n3,400"],
  },
  {
    src: "Review question 13",
    q: "Segment table: segment 0 (base 200, limit 715), 1 (2150, 25), 2 (220, 50), 3 (1250, 580), 4 (1850, 90). Find the physical addresses for (0,320), (1,10), (2,430), (3,400) and (4,112).",
    seg: ["200,715\n2150,25\n220,50\n1250,580\n1850,90", "0,320\n1,10\n2,430\n3,400\n4,112"],
  },
  {
    src: "GATE 2014 · Review question",
    q: "A paging system has a TLB. The whole page table and all pages are in physical memory. TLB search takes 10 ms, a memory access takes 80 ms and the TLB hit ratio is 0.6. Find the effective memory access time.",
    run: () => tlbEat({ t: 10, m: 80, h: 0.6, unit: "ms" }),
  },
  {
    src: "Review question 9",
    q: "A memory system has a TLB. TLB search time is 20 ns and main memory access time is 100 ns. If the desired effective access time is 120 ns, what should the hit ratio be?",
    run: () => tlbEat({ t: 20, m: 100, mode: "findh", target: 120, unit: "ns" }),
  },
  {
    src: "Review question 23",
    q: "Memory access time is 300 ns and the average page-fault service time is 8 ms. One access in 2,000 causes a page fault. Find the slowdown factor, and the fault rate needed to keep degradation below 10%.",
    run: () => demandPaging({ m: 300, S: 8e6, p: 1 / 2000, degr: 10 }),
  },
  {
    src: "GATE · page fault",
    q: "Page fault service time is 10 ms and the average memory access time is 20 ns. One page fault happens every 10^6 memory accesses. What is the effective access time?",
    run: () => demandPaging({ m: 20, S: 1e7, p: 1e-6 }),
  },
];

// ---------- User interface ----------
if (typeof document !== "undefined") {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const num = (id) => parseFloat(String($(id).value).replace(/,/g, ""));
  const unitVal = (id, unitId) => num(id) * UNITS[$(unitId).value];

  function workHtml(r) {
    if (r.error) return `<p class="err">${esc(r.error)}</p>`;
    return `<ol class="work">${r.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol><div class="answer">${esc(r.answer)}</div>`;
  }
  function show(id, r) { $(id).innerHTML = workHtml(r); }

  function segHtml(r) {
    if (r.error) return `<p class="err">${esc(r.error)}</p>`;
    return `<div class="scroll"><table class="cmp"><thead><tr><th>Logical (s, d)</th><th>Base</th><th>Limit</th><th>Working</th><th>Result</th></tr></thead><tbody>${r.results
      .map((x) => `<tr class="${x.ok ? "okrow" : "badrow"}"><td>(${x.s}, ${x.d})</td><td>${x.base ?? "-"}</td><td>${x.limit ?? "-"}</td><td>${esc(x.text)}</td><td><b>${esc(x.result)}</b></td></tr>`)
      .join("")}</tbody></table></div>`;
  }

  function live(ids, fn) {
    ids.forEach((id) => { if ($(id)) { $(id).addEventListener("input", fn); $(id).addEventListener("change", fn); } });
    fn();
  }

  // Paging page
  if ($("a_out")) {
    live(["a_pages", "a_size", "a_frames"], () => show("a_out", bitsFromCounts({ pages: num("a_pages"), pageSize: num("a_size"), frames: num("a_frames") })));
    live(["b_vbits", "b_phys", "b_physUnit", "b_page", "b_pageUnit", "b_pte", "b_pteMode"], () => {
      const mode = $("b_pteMode").value;
      $("b_pte").disabled = mode === "auto";
      const phys = $("b_phys").value.trim() ? unitVal("b_phys", "b_physUnit") : null;
      show("b_out", pageTableSize({ vBits: num("b_vbits"), physBytes: phys, pageBytes: unitVal("b_page", "b_pageUnit"), pteMode: mode, pteValue: num("b_pte") }));
    });
    live(["c_addr", "c_page", "c_table"], () => {
      const t = parseFrames($("c_table").value);
      show("c_out", t.error ? t : translatePage({ addr: num("c_addr"), pageSize: num("c_page"), table: t.table }));
    });
    live(["d_proc", "d_page"], () => show("d_out", internalFragmentation({ procSize: num("d_proc"), pageSize: num("d_page") })));
  }

  // Segmentation page
  if ($("s_out")) {
    const presets = {
      isa2: ["2000,715\n5150,25\n220,50\n8250,580", "0,222\n1,10\n2,430\n3,400"],
      q13: ["200,715\n2150,25\n220,50\n1250,580\n1850,90", "0,320\n1,10\n2,430\n3,400\n4,112"],
      small: ["5000,400\n9000,1200", "0,100\n0,450\n1,1199"],
    };
    const run = () => { $("s_out").innerHTML = segHtml(segmentTranslate($("s_table").value, $("s_req").value)); };
    document.querySelectorAll("[data-preset]").forEach((b) => b.addEventListener("click", () => {
      const p = presets[b.dataset.preset];
      $("s_table").value = p[0];
      $("s_req").value = p[1];
      run();
    }));
    live(["s_table", "s_req"], run);
  }

  // TLB page
  if ($("t_out")) {
    live(["t_t", "t_m", "t_h", "t_levels", "t_mode", "t_target", "t_unit"], () => {
      const mode = $("t_mode").value;
      $("t_h").disabled = mode === "findh";
      $("t_target").disabled = mode === "eat";
      show("t_out", tlbEat({ t: num("t_t"), m: num("t_m"), h: parseHit($("t_h").value), levels: Number($("t_levels").value), mode, target: num("t_target"), unit: $("t_unit").value }));
    });
    const F = { ns: 1, us: 1000, ms: 1e6 };
    live(["e_m", "e_mUnit", "e_s", "e_sUnit", "e_p", "e_degr"], () => {
      show("e_out", demandPaging({ m: num("e_m") * F[$("e_mUnit").value], S: num("e_s") * F[$("e_sUnit").value], p: parseProb($("e_p").value), degr: num("e_degr") || 0 }));
    });
  }

  // Practice page
  if ($("practice")) {
    $("practice").innerHTML = PRACTICE.map((p, i) => `<details class="qa" data-i="${i}"><summary>${esc(p.q)}</summary><p class="src">${esc(p.src)}</p><div class="body"></div></details>`).join("");
    $("practice").addEventListener("toggle", (e) => {
      const d = e.target;
      if (!d.open || d.dataset.done) return;
      const p = PRACTICE[Number(d.dataset.i)];
      d.querySelector(".body").innerHTML = p.seg ? segHtml(segmentTranslate(p.seg[0], p.seg[1])) : workHtml(p.run());
      d.dataset.done = "1";
    }, true);
  }
}

if (typeof module !== "undefined") {
  module.exports = { bitsFromCounts, pageTableSize, translatePage, parseFrames, internalFragmentation, segmentTranslate, tlbEat, parseHit, demandPaging, parseProb, virtualBitsFromTable, PRACTICE, UNITS };
}

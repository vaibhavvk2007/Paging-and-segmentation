const $ = id => document.getElementById(id);
let tlb = [], hits = 0, total = 0, timers = [];

function read() {
  const size = Number($('size').value);
  const table = $('table').value.split(',').map(x => x.trim() === '-' ? null : /^\s*[0-7]\s*$/.test(x) ? Number(x) : NaN);
  const used = table.filter(f => f !== null);
  if (!Number.isInteger(size) || size < 1) return { error: 'Page size must be a positive whole number.' };
  if (used.some(Number.isNaN)) return { error: 'Use frame numbers 0 to 7, or - for a page not in memory.' };
  if (new Set(used).size !== used.length) return { error: 'Two pages cannot share one frame.' };
  return { size, table };
}

const row = (text, on) => `<div class="slot${on ? ' on' : ''}">${text}</div>`;

function draw(table, page, frame) {
  $('pt').innerHTML = table.map((f, p) => row(`Page ${p} → ${f === null ? 'not in memory' : 'Frame ' + f}`, p === page)).join('');
  $('tlb').innerHTML = [0, 1, 2, 3].map(i => tlb[i] ? row(`Page ${tlb[i][0]} → Frame ${tlb[i][1]}`, tlb[i][0] === page) : row('empty')).join('');
  $('mem').innerHTML = [0, 1, 2, 3, 4, 5, 6, 7].map(f => {
    const p = table.indexOf(f);
    return row(`Frame ${f}: ${p < 0 ? 'free' : 'Page ' + p}`, f === frame);
  }).join('');
  $('stats').textContent = total ? `TLB hits: ${hits} of ${total}. Hit ratio ${(100 * hits / total).toFixed(0)}%. EAT = ${(220 - 100 * hits / total).toFixed(1)} ns (TLB 20 ns, memory 100 ns).` : 'Translate an address to start.';
}

function clear() { timers.forEach(clearTimeout); timers = []; $('log').innerHTML = ''; }

$('go').onclick = () => {
  clear();
  const { size, table, error } = read();
  const addr = Number($('addr').value);
  const fail = msg => { $('log').innerHTML = `<li>${msg}</li>`; };
  if (error) return fail(error);
  if (!Number.isInteger(addr) || addr < 0) return fail('Logical address must be 0 or more.');
  const p = Math.floor(addr / size), d = addr % size;
  draw(table);
  if (p >= table.length) return fail(`Page ${p} is outside the page table: invalid address (trap).`);
  const steps = [[`Page number = floor(${addr} / ${size}) = ${p}, offset = ${d}`]];
  const found = tlb.find(e => e[0] === p);
  const f = table[p];
  steps.push([found ? `TLB hit: page ${p} is already in the TLB.` : `TLB miss: look up page ${p} in the page table.`, p]);
  if (f === null) steps.push([`Page fault: page ${p} is not in memory. The OS must load it from disk.`, p]);
  else steps.push([`Physical address = ${f} × ${size} + ${d} = ${f * size + d}`, p, f]);
  if (f !== null) {
    total++;
    if (found) hits++;
    else { tlb.push([p, f]); if (tlb.length > 4) tlb.shift(); }
  }
  steps.forEach(([text, page, frame], i) => timers.push(setTimeout(() => {
    $('log').insertAdjacentHTML('beforeend', `<li>${text}</li>`);
    draw(table, page, frame);
  }, i * 900)));
};

function reset() { clear(); tlb = []; hits = total = 0; const c = read(); draw(c.table || []); }
$('reset').onclick = reset;
$('table').onchange = $('size').onchange = reset;
reset();

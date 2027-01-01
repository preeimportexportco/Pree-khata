/* =====================================================================
   Pree Khata — share-pdf.js (v57)
   One way to share anything: a WhatsApp text, a real PDF file (download, or send the file
   straight to WhatsApp from a phone), and the same buttons on every ledger, bill and report.
     PK.share.text(text, phone?)          → WhatsApp (to that number, or pick a chat)
     PK.pdf.make(spec) → Blob             → a real PDF (jsPDF + tables, ₹ font), loaded on first use
     PK.share.pdf(spec, text?)            → phone: share the PDF file (WhatsApp etc.) · computer: download it
     PK.share.buttons(key) / PK.share.bind(root, key, { text, pdf, phone })
   ===================================================================== */
(function (PK) {
  'use strict';
  if (!PK) return;
  const { esc } = PK.u;

  const loaded = {};
  const loadScript = (src) => loaded[src] || (loaded[src] = new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = src; s.async = true;
    s.onload = () => ok(); s.onerror = () => { delete loaded[src]; no(new Error('PDF banane ki file load nahi hui — internet check kariye')); };
    document.head.appendChild(s);
  }));
  async function lib() {
    await loadScript('vendor/jspdf-4.2.1.min.js');
    await Promise.all([loadScript('vendor/jspdf-autotable-5.0.9.min.js'), loadScript('vendor/pk-pdf-font.js')]);
    const J = window.jspdf && window.jspdf.jsPDF;
    if (!J) throw new Error('PDF tayyar nahi hua — page dobara kholiye');
    return J;
  }
  const safeName = (n) => String(n || 'khata').replace(/[^\w.\- ]+/g, '-').replace(/\s+/g, '-').replace(/-+/g, '-').slice(0, 80);
  /* ₹ amounts in a PDF cell: the font has ₹, the table lines them up right */

  /** spec = { title, subtitle, lines:[…], head:[…], body:[[…]], foot:[…], right:[col idx], bold:[row idx], note, fileName, wide } */
  async function make(spec) {
    const J = await lib();
    const doc = new J({ unit: 'pt', format: 'a4', orientation: spec.wide ? 'landscape' : 'portrait' });
    const F = window.PK_PDF_FONT;
    if (F) { doc.addFileToVFS('pkfont.ttf', F.regular); doc.addFont('pkfont.ttf', 'PK', 'normal'); doc.addFileToVFS('pkfont-b.ttf', F.bold); doc.addFont('pkfont-b.ttf', 'PK', 'bold'); }
    const font = F ? 'PK' : 'helvetica';
    const W = doc.internal.pageSize.getWidth(), M = 36;
    const c = PK.client() || {};
    let y = M + 4;
    doc.setFont(font, 'bold'); doc.setFontSize(16); doc.setTextColor(20); doc.text(String(c.business_name || 'Bolta Sunta Khata'), M, y);
    doc.setFont(font, 'normal'); doc.setFontSize(9); doc.setTextColor(90);
    const addr = [c.address, c.place, c.pincode].filter(Boolean).join(', ');
    if (addr || c.gstin) { y += 13; doc.text([addr, c.gstin && c.gst_enabled ? `GSTIN ${c.gstin}` : ''].filter(Boolean).join('  ·  '), M, y); }
    y += 20; doc.setFont(font, 'bold'); doc.setFontSize(13); doc.setTextColor(185, 28, 28); doc.text(String(spec.title || ''), M, y);
    doc.setFont(font, 'normal'); doc.setFontSize(10); doc.setTextColor(60);
    for (const l of [spec.subtitle, ...(spec.lines || [])].filter(Boolean)) { y += 14; doc.text(doc.splitTextToSize(String(l), W - 2 * M), M, y); }
    const right = new Set(spec.right || []), colStyles = {};
    for (const i of right) colStyles[i] = { halign: 'right' };
    const opts = {
      startY: y + 12, margin: { left: M, right: M, bottom: 44 },
      head: [spec.head], body: spec.body, foot: spec.foot ? [spec.foot] : undefined, showFoot: 'lastPage',
      styles: { font, fontSize: 9, cellPadding: 5, lineColor: [226, 232, 240], lineWidth: 0.5, textColor: 30, overflow: 'linebreak' },
      headStyles: { font, fontStyle: 'bold', fillColor: [185, 28, 28], textColor: 255 },
      footStyles: { font, fontStyle: 'bold', fillColor: [241, 245, 249], textColor: 20 },
      columnStyles: colStyles,
      didParseCell: (d) => { if (right.has(d.column.index) && d.section !== 'body') d.cell.styles.halign = 'right'; if (d.section === 'body' && (spec.bold || []).includes(d.row.index)) d.cell.styles.fontStyle = 'bold'; },
      didDrawPage: () => {
        const H = doc.internal.pageSize.getHeight();
        doc.setFont(font, 'normal'); doc.setFontSize(8); doc.setTextColor(130);
        doc.text(`Bolta Sunta Khata · khata.preetech.in · ${new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}`, M, H - 20);
        doc.text(`Page ${doc.internal.getNumberOfPages()}`, W - M, H - 20, { align: 'right' });
      },
    };
    if (typeof doc.autoTable === 'function') doc.autoTable(opts);
    else if (window.jspdf_autotable && window.jspdf_autotable.autoTable) window.jspdf_autotable.autoTable(doc, opts);
    else throw new Error('PDF table tayyar nahi hua — page dobara kholiye');
    if (spec.note) {
      const yy = (doc.lastAutoTable && doc.lastAutoTable.finalY) || y;
      doc.setFont(font, 'normal'); doc.setFontSize(9); doc.setTextColor(90);
      doc.text(doc.splitTextToSize(String(spec.note), W - 2 * M), M, yy + 18);
    }
    return doc.output('blob');
  }

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  const phoneDigits = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length >= 10 ? (d.length === 10 ? `91${d}` : d) : ''; };
  const isPhone = () => /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent || '');

  const share = {
    /** WhatsApp text: to that number when given, else the phone's share sheet / WhatsApp chat picker */
    async text(text, phone) {
      const to = phoneDigits(phone), t = String(text || '');
      if (to) { window.open(`https://wa.me/${to}?text=${encodeURIComponent(t)}`, '_blank', 'noopener'); return; }
      if (navigator.share && isPhone()) { try { await navigator.share({ text: t }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
      window.open(`https://wa.me/?text=${encodeURIComponent(t)}`, '_blank', 'noopener');
    },
    /** make the PDF, then: phone → share the file (pick WhatsApp) · computer or mode 'download' → save it */
    async pdf(spec, text, mode) {
      const name = `${safeName(spec.fileName || spec.title)}.pdf`;
      PK.toast('PDF ban raha hai…');
      let blob;
      try { blob = await make(spec); } catch (e) { PK.toast(e.message || 'PDF nahi bana', 'error'); return; }
      if (mode !== 'download' && isPhone()) {
        const file = new File([blob], name, { type: 'application/pdf' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          try { await navigator.share({ files: [file], title: name, text: text ? String(text).slice(0, 300) : undefined }); return; }
          catch (e) { if (e && e.name === 'AbortError') return; }
        }
      }
      download(blob, name); PK.toast(`${name} download ho gaya`);
    },
    /** the three buttons used everywhere */
    buttons(key, { wa = true, pdf = true, print = false, csv = false } = {}) {
      const b = (act, label, cls) => `<button type="button" data-sh="${esc(key)}:${act}" class="${PK.cls.btnSm} ${cls}">${label}</button>`;
      return [wa ? b('wa', 'WhatsApp', 'bg-wa text-white hover:bg-wa-dark') : '',
        pdf ? b('pdf', isPhone() ? 'PDF bhejo' : 'PDF download', 'bg-red-50 text-red-800 border border-red-200 hover:bg-red-100') : '',
        pdf && isPhone() ? b('pdfdl', 'PDF save', 'bg-slate-100 hover:bg-slate-200') : '',
        print ? b('print', 'Print', 'bg-slate-100 hover:bg-slate-200') : '', csv ? b('csv', 'CSV', 'bg-slate-100 hover:bg-slate-200') : ''].join('');
    },
    /** o = { text: () => string, pdf: () => spec, phone, print: fn, csv: fn } */
    bind(root, key, o) {
      root.querySelectorAll(`[data-sh^="${key}:"]`).forEach((btn) => {
        const act = btn.dataset.sh.split(':').pop();
        btn.onclick = async () => {
          if (act === 'wa') return share.text(o.text(), typeof o.phone === 'function' ? o.phone() : o.phone);
          if (act === 'pdf' || act === 'pdfdl') { btn.disabled = true; try { await share.pdf(o.pdf(), o.text ? o.text() : '', act === 'pdfdl' ? 'download' : undefined); } finally { btn.disabled = false; } return; }
          if (act === 'print' && o.print) return o.print();
          if (act === 'csv' && o.csv) return o.csv();
        };
      });
    },
  };
  PK.pdf = { make, download };
  PK.share = share;
  /* amounts for PDF cells: plain ₹ text, no HTML */
  PK.pdfRs = (v) => PK.u.rs(v);
})(window.PK);

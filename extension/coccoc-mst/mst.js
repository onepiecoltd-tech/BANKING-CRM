// Read only the visible company table whose tax code matches the requested profile.
(() => {
  if (window.__plh_mst) return;
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  const norm = value => clean(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd')
    .toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
  const firstLine = text => text.split(/\r?\n|\bNgoài ra,/i).map(clean).find(Boolean) || '';
  function profile({ taxCode }) {
    if (!mstSources.profileURL(location.href, taxCode)) return null;
    if (document.readyState === 'loading') return { pending: true };
    for (const table of document.querySelectorAll('table')) {
      const fields = {};
      for (const row of table.rows) {
        if (row.cells.length !== 2 || !row.getClientRects().length) continue;
        const [labelCell, valueCell] = row.cells;
        const label = clean(labelCell.innerText).replace(/^[^\p{L}]+|[:\s]+$/gu, '');
        const key = norm(label);
        let value = valueCell.innerText.trim();
        if (/dai dien|giam doc/.test(key)) value = firstLine(value).split(/\s*Ngoài ra,/i)[0].trim();
        if (['dien thoai', 'so dien thoai'].includes(key)) value = value.split(/(?:ẩn|hiện|xem|bấm để xem) số điện thoại/i)[0].trim();
        if (label && value) fields[label] = clean(value);
      }
      const values = new Map(Object.entries(fields).map(([k, v]) => [norm(k), v]));
      const get = (...keys) => keys.map(key => values.get(key)).find(Boolean) || '';
      if (get('ma so thue') !== taxCode) continue;
      const heading = table.querySelector('thead th, thead td, tr:first-child > [colspan]') || document.querySelector('h1');
      const name = clean(heading?.innerText).replace(new RegExp('^' + taxCode + '\\s*[-–:]\\s*'), '');
      if (!name || values.size < 2) return { pending: true };
      const representative = get('nguoi dai dien', 'nguoi dai dien phap luat', 'nguoi dai dien theo phap luat', 'dai dien phap luat');
      const director = get('giam doc', 'tong giam doc');
      const phone = get('dien thoai', 'so dien thoai');
      const industry = get('nganh nghe chinh');
      const industryTable = [...document.querySelectorAll('table')].find(other => other !== table && norm(other.querySelector('thead')?.innerText).includes('nganh'));
      const industries = industryTable ? [...industryTable.querySelectorAll('tbody tr')].map(row => clean(row.innerText)).filter(Boolean).join('\n') : '';
      return { taxCode, name, representative, director, phone, industry, industries, fields,
        address: get('dia chi', 'dia chi tru so', 'dia chi thue'), operatingStatus: get('tinh trang', 'tinh trang hoat dong', 'trang thai hoat dong'),
        businessType: get('loai hinh dn', 'loai hinh doanh nghiep'), sourceURL: location.origin + location.pathname, checkedAt: new Date().toISOString() };
    }
    return { pending: true };
  }
  window.__plh_mst = { profile };
})();

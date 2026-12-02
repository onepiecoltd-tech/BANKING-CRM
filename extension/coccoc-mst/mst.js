// Đọc bảng thông tin công khai trên hồ sơ Mã Số Thuế.
(() => {
  if (window.__plh_mst) return;
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  const norm = value => clean(value).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
  const visible = element => Boolean(element && element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden');
  function field(table, labels) {
    for (const row of table.querySelectorAll('tr')) {
      const cells = [...row.children].filter(cell => ['TD', 'TH'].includes(cell.tagName));
      if (cells.length < 2) continue;
      const label = norm(cells[0].innerText).replace(/^[^a-z0-9]+/, '');
      if (labels.some(value => label === norm(value))) return cells[1];
    }
    return null;
  }
  const firstLine = cell => String(cell?.innerText || '').split(/\r?\n/).map(clean).find(Boolean) || '';
  // Mã Số Thuế che một phần số ("02223751150 0982 Ẩn số điện thoại") nên chuỗi bắt được
  // có thể dính hai cụm. Giữ tiền tố hợp lệ dài nhất, bỏ phần bị che.
  const PHONE = /^(?:0\d{9,10}|\+84\d{9,10}|1800\d{4,6}|1900\d{4,6})$/;
  const validPhone = digits => {
    for (let length = digits.length; length >= 9; length--) {
      const candidate = digits.slice(0, length);
      if (PHONE.test(candidate)) return candidate;
    }
    return '';
  };

  function taxProfile(row) {
    const taxCode = row.taxCode;
    if (!new RegExp(`^/${taxCode}-[a-z0-9-]+/?$`, 'i').test(location.pathname)) return null;
    const tables = [...document.querySelectorAll('table')];
    const table = tables.find(candidate => clean(field(candidate, ['Mã số thuế'])?.innerText) === taxCode);
    if (!table || document.readyState !== 'complete') return { pending: true };
    const name = clean(table.querySelector('thead')?.innerText || document.querySelector('h1')?.innerText).replace(new RegExp(`^${taxCode}\\s*[-–:]\\s*`), '');
    if (!name) return { pending: true };
    const representativeCell = field(table, ['Người đại diện', 'Người đại diện pháp luật', 'Đại diện pháp luật']);
    const representative = clean([...representativeCell?.querySelectorAll('a') || []].find(visible)?.innerText || firstLine(representativeCell));
    const address = clean(field(table, ['Địa chỉ'])?.innerText || field(table, ['Địa chỉ thuế'])?.innerText);
    const operatingStatus = clean(field(table, ['Tình trạng', 'Tình trạng hoạt động', 'Trạng thái hoạt động'])?.innerText);
    const industry = firstLine(field(table, ['Ngành nghề chính']));
    const rawPhone = String(field(table, ['Điện thoại', 'Số điện thoại'])?.innerText || '');
    const phone = [...new Set((rawPhone.match(/(?:\+84|0)\d(?:[\s().-]*\d){8,10}|(?:1800|1900)(?:[\s.-]*\d){4,6}/g) || []).map(value => validPhone(value.replace(/[\s().-]/g, ''))).filter(Boolean))].join('; ');
    const industryTable = tables.find(candidate => candidate !== table && norm(candidate.querySelector('thead')?.innerText).includes('nganh'));
    const industries = industryTable ? [...industryTable.querySelectorAll('tbody tr')].map(item => clean(item.innerText)).filter(Boolean).join('\n') : '';
    return { taxCode, name, address, operatingStatus, representative, industry, industries, phone, sourceURL: location.origin + location.pathname, checkedAt: new Date().toISOString() };
  }

  window.__plh_mst = { profile: taxProfile };
})();

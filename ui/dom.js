const numberFormatter = new Intl.NumberFormat('en', { maximumFractionDigits: 3 });
const resultFormatter = new Intl.NumberFormat('en', { maximumSignificantDigits: 10 });

export function node(tag, content, className) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content === undefined || content === null) return element;
  if (Array.isArray(content)) {
    element.append(...content);
  } else if (content instanceof Node) {
    element.append(content);
  } else {
    element.textContent = String(content);
  }
  return element;
}

export function byId(id) {
  const element = document.getElementById(id);
  if (!element) throw new Error('Missing interface element: ' + id);
  return element;
}

export function number(value) {
  return Number.isFinite(value) ? numberFormatter.format(value) : '—';
}

export function quantity(value) {
  if (!Number.isFinite(value)) return '—';
  if (value !== 0 && Math.abs(value) < 1e-6) return value.toExponential(4);
  return resultFormatter.format(value);
}

export function millis(value) {
  return Number.isFinite(value) ? number(value) + ' ms' : '—';
}

export function byteCount(value) {
  return Number.isFinite(value) ? number(value) + ' B' : '—';
}

export function setNotice(element, message, status = '') {
  element.textContent = message;
  if (status) {
    element.dataset.status = status;
  } else {
    delete element.dataset.status;
  }
}

export function dataTable(caption, headings, rows) {
  const head = node('thead', node('tr', headings.map(name => {
    const cell = node('th', name);
    cell.scope = 'col';
    return cell;
  })));
  const body = node('tbody');
  for (const fields of rows) {
    body.append(node('tr', fields.map(field => node('td', field))));
  }
  const label = node('caption', caption);
  if (!rows.length) {
    const cell = node('td', 'No entries', 'minor');
    cell.colSpan = headings.length;
    body.append(node('tr', cell));
  }
  return node('table', [label, head, body]);
}

export function facts(items) {
  return node('dl', items.map(([name, value]) => node('div', [
    node('dt', name),
    node('dd', value)
  ])), 'facts');
}

export function option(value, label = value) {
  const element = node('option', label);
  element.value = value;
  return element;
}

export function formValues(form) {
  return Object.fromEntries(new FormData(form));
}

export function exportJSON(name, value) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  const href = URL.createObjectURL(blob);
  const link = node('a');
  link.href = href;
  link.download = name;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
}

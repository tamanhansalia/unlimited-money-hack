import { h } from '../core/dom.js';
import { button } from '../core/components.js';

// Edit the same typed scene data that the engine normalizes for export.
export function sceneDataFields(scene, change) {
  const d = scene.data ||= {};
  const fields = h('div', { class: 'exp-data-fields' });
  function input(obj, key, name, limit, multiline = false, after) {
    const value = obj[key] ?? '';
    const control = h(multiline ? 'textarea' : 'input', {
      class: 'input', value: multiline && Array.isArray(value) ? value.join('\n') : value, maxLength: limit,
      'aria-label': name, rows: multiline ? 3 : undefined
    });
    control.oninput = () => {
      obj[key] = multiline ? control.value.split('\n') : control.value;
      after?.();
      change();
    };
    return h('label', { class: 'field' }, h('span', { class: 'field__label', text: name }), control);
  }
  function list(key, name, columns, max) {
    const rows = d[key] ||= [];
    while (rows.length < 2) rows.push({});
    const group = h('div', { class: 'exp-data-fields' });
    function paint() {
      group.replaceChildren(...rows.map((row, i) => h('div', { class: 'exp-data-row' },
        ...columns.map(([field, label, limit]) => input(row, field, label + ' ' + (i + 1), limit, false, () => {
          // A formatted value inherited from the AI can contradict the new number.
          if (field === 'value') { delete row.display; delete d.callout; }
        })),
        rows.length > 2 && button({ label: 'Remove', size: 'sm', variant: 'ghost',
          onClick: () => { rows.splice(i, 1); paint(); change(); } }))));
      if (rows.length < max) group.append(button({ label: 'Add ' + name, size: 'sm',
        onClick: () => { rows.push({}); paint(); change(); } }));
    }
    paint();
    fields.append(group);
  }

  switch (scene.visualType) {
    case 'stat_counter':
      fields.append(input(d, 'value', 'Value', 24), input(d, 'unit', 'Unit', 24), input(d, 'label', 'Label', 80));
      break;
    case 'bar_chart':
    case 'line_chart': {
      const bars = scene.visualType === 'bar_chart';
      list(bars ? 'bars' : 'points', bars ? 'bar' : 'point', [['label', 'Label', 22], ['value', 'Value', 18]], bars ? 5 : 7);
      fields.append(input(d, 'unit', 'Unit', 20, false, () => {
        for (const row of d.bars || d.points) delete row.display;
        delete d.callout;
      }), input(d, 'source', 'Source', 64));
      break;
    }
    case 'process_flow': list('steps', 'step', [['title', 'Step', 32], ['detail', 'Detail', 60]], 4); break;
    case 'timeline_steps': list('events', 'event', [['date', 'Date', 16], ['title', 'Event', 34]], 4); break;
    case 'comparison_split':
      for (const side of ['left', 'right']) {
        const obj = d[side] ||= {};
        fields.append(input(obj, 'title', side === 'left' ? 'First option' : 'Second option', 28),
          input(obj, 'points', 'Points · one per line, up to 3', 170, true));
      }
      break;
    case 'code_terminal':
      fields.append(input(d, 'filename', 'Filename', 34), input(d, 'lines', 'Code · up to 6 lines', 353, true));
      break;
    case 'quote_callout':
      fields.append(input(d, 'quote', 'Quote', 145), input(d, 'attribution', 'Attribution', 56)); break;
    case 'takeaway_close': fields.append(input(d, 'takeaway', 'Takeaway', 100)); break;
    default: fields.append(input(scene, 'subtext', 'Supporting text', 100), input(d, 'metric', 'Key figure (optional)', 20), input(d, 'parts', 'Diagram · up to 4 short labels in order, one per line', 107, true));
  }
  return fields;
}

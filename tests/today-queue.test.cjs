const assert = require('node:assert/strict');
const test = require('node:test');
const { buildTodayQueue, dayNumber, lagosDate } = require('../shared/today-queue');

test('Today queue prioritizes customer replies, urgent invoices, upcoming invoices, then quote follow-up', () => {
  const projects = [
    { id: 'p1', name: 'Quote project', customer: 'A', status: 'Quote ready' },
    { id: 'p2', name: 'Reply project', customer: 'B', status: 'In progress', customerMessages: [{ from: 'Customer', message: 'Please confirm the date.' }] },
    { id: 'p3', name: 'Change project', customer: 'C', status: 'In progress', customerRequest: { status: 'Pending review', message: 'Can you revise the panels?' }, customerMessages: [{ from: 'Customer', message: 'Can you revise the panels?' }] },
    { id: 'p4', name: 'Invoice project', customer: 'D', phone: '08035550182', status: 'In progress' },
    { id: 'p5', name: 'Accepted project', customer: 'E', status: 'Customer accepted', customerMessages: [{ from: 'Customer', message: 'Accepted the quotation.' }] },
    { id: 'p6', name: 'Invoiced accepted project', customer: 'F', status: 'Customer accepted', customerMessages: [{ from: 'Customer', message: 'Accepted the quotation.' }] }
  ];
  const invoices = [
    { id: 'overdue', projectId: 'p4', customer: 'D', amount: 1000, paid: 200, due: '2026-12-09', status: 'Part paid' },
    { id: 'due', projectId: 'p4', customer: 'D', amount: 500, paid: 0, due: '2026-12-10', status: 'Unpaid', paymentNotices: [{ amount: 500, reference: 'TXN-987', status: 'Needs installer verification' }] },
    { id: 'soon', projectId: 'p4', customer: 'D', amount: 600, paid: 0, due: '2026-12-12', status: 'Unpaid' },
    { id: 'paid', projectId: 'p4', amount: 300, paid: 300, due: '2026-12-09', status: 'Paid' },
    { id: 'revised', projectId: 'p4', amount: 300, paid: 0, due: '2026-12-09', status: 'Revised', replacedBy: 'revision-2' },
    { id: 'far', projectId: 'p4', amount: 300, paid: 0, due: '2026-12-15', status: 'Unpaid' },
    { id: 'accepted-invoice', projectId: 'p6', amount: 400, paid: 0, due: '2026-12-20', status: 'Unpaid' },
    { id: 'void', projectId: 'p4', amount: 300, paid: 0, due: '2026-12-09', status: 'Void' }
  ];
  const tasks = buildTodayQueue({ projects, invoices, today: '2026-12-10' });
  assert.deepEqual(tasks.map(task => task.id), ['reply:p2', 'change:p3', 'notice:due:TXN-987', 'invoice:overdue', 'invoice:due', 'invoice-create:p5', 'invoice:soon', 'quote:p1']);
  assert.equal(tasks.find(task => task.id === 'invoice:overdue').balance, 800);
  assert.equal(tasks.find(task => task.id === 'invoice:due').phone, '08035550182');
  assert.equal(tasks.find(task => task.id === 'notice:due:TXN-987').kind, 'payment-notice');
});

test('Today queue rejects impossible and unrecognized dates instead of guessing due dates', () => {
  assert.equal(dayNumber('2026-02-29'), null);
  const tasks = buildTodayQueue({ projects: [], invoices: [{ id: 'bad-date', amount: 100, paid: 0, due: 'soon' }], today: '2026-12-10' });
  assert.deepEqual(tasks, []);
});

test('Today dates use the Africa/Lagos calendar day', () => {
  assert.equal(lagosDate(new Date('2026-12-10T23:30:00.000Z')), '2026-12-11');
});

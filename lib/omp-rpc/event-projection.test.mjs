import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url);
const { OmpEventProjector, OMP_DROPPED_AGENT_EVENTS, extensionUiAwaitsAnswer } = await jiti.import('./event-projection.ts');

const one = (projector, frame) => {
  const events = projector.projectAgentEvent(frame);
  assert.equal(events.length, 1);
  return events[0];
};

test('a pi-shaped session event passes through untouched', () => {
  const projector = new OmpEventProjector();
  const message = { role: 'assistant', content: [] };
  const frame = { type: 'message_start', message, messageId: 'm1' };
  const event = one(projector, frame);
  assert.equal(event, frame);
  assert.equal(event.message, message);
});

test('message_update keeps the assistant event, partial included', () => {
  const projector = new OmpEventProjector();
  const partial = { role: 'assistant', content: [{ type: 'text', text: 'hi' }] };
  const event = one(projector, {
    type: 'message_update',
    message: partial,
    messageId: 'm1',
    assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'hi', partial },
  });
  assert.equal(event.type, 'message_update');
  assert.equal(event.assistantMessageEvent.partial, partial);
  assert.equal(event.assistantMessageEvent.delta, 'hi');
});

test('tool execution frames pass through with their payload', () => {
  const projector = new OmpEventProjector();
  const start = one(projector, { type: 'tool_execution_start', toolCallId: 'c1', toolName: 'read', args: { path: 'a' } });
  assert.deepEqual(start.args, { path: 'a' });
  const update = one(projector, { type: 'tool_execution_update', toolCallId: 'c1', toolName: 'read', partialResult: { content: [] } });
  assert.deepEqual(update.partialResult, { content: [] });
  const end = one(projector, { type: 'tool_execution_end', toolCallId: 'c1', toolName: 'read', result: { content: [{ type: 'text', text: 'ok' }] }, isError: false });
  assert.equal(end.isError, false);
  assert.deepEqual(end.result.content, [{ type: 'text', text: 'ok' }]);
  assert.equal('durationMs' in end, false);
});

test('agent_end keeps the run messages and never retries', () => {
  const projector = new OmpEventProjector();
  const messages = [{ role: 'user' }];
  const event = one(projector, { type: 'agent_end', messages, isTerminal: true, yielded: true });
  assert.equal(event.type, 'agent_end');
  assert.equal(event.messages, messages);
  assert.equal(event.willRetry, false);
});

test('a compaction carries the kind its start frame announced', () => {
  const projector = new OmpEventProjector();
  const start = one(projector, { type: 'auto_compaction_start', reason: 'overflow', action: 'remote' });
  assert.deepEqual(start, { type: 'compaction_start', reason: 'overflow' });
  const end = one(projector, { type: 'auto_compaction_end', action: 'remote', aborted: false, willRetry: true, result: { summary: 's' } });
  assert.equal(end.type, 'compaction_end');
  assert.equal(end.reason, 'overflow');
  assert.equal(end.willRetry, true);
  assert.deepEqual(end.result, { summary: 's' });
  assert.equal('errorMessage' in end, false);
  one(projector, { type: 'manual_compaction_start' });
  const manual = one(projector, { type: 'manual_compaction_end', aborted: true, errorMessage: 'gone' });
  assert.equal(manual.reason, 'manual');
  assert.equal(manual.aborted, true);
  assert.equal(manual.errorMessage, 'gone');
});

test('a compaction reason pi has no name for becomes threshold', () => {
  const projector = new OmpEventProjector();
  const start = one(projector, { type: 'auto_compaction_start', reason: 'idle', action: 'shake' });
  assert.equal(start.reason, 'threshold');
  const end = one(projector, { type: 'auto_compaction_end', action: 'shake', aborted: false, willRetry: false });
  assert.equal(end.reason, 'threshold');
});

test('thinking_level_changed names the level the frame carries', () => {
  const projector = new OmpEventProjector();
  assert.deepEqual(one(projector, { type: 'thinking_level_changed', thinkingLevel: 'high' }), { type: 'thinking_level_changed', level: 'high' });
  assert.deepEqual(one(projector, { type: 'thinking_level_changed' }), { type: 'thinking_level_changed', level: 'off' });
});

test('queue_update drops the live-steering count and coerces the lists', () => {
  const projector = new OmpEventProjector();
  const event = one(projector, { type: 'queue_update', steering: ['a', 3], followUp: 'no', liveSteered: 2 });
  assert.deepEqual(event, { type: 'queue_update', steering: ['a'], followUp: [] });
});

test('session_info_update becomes pi session_info_changed', () => {
  const projector = new OmpEventProjector();
  assert.deepEqual(one(projector, { type: 'session_info_update', sessionId: 's1', title: 'Renamed' }), { type: 'session_info_changed', name: 'Renamed' });
  assert.deepEqual(one(projector, { type: 'session_info_update', sessionId: 's1' }), { type: 'session_info_changed', name: undefined });
});

test('every documented gap yields no event', () => {
  const projector = new OmpEventProjector();
  for (const { type } of OMP_DROPPED_AGENT_EVENTS) {
    assert.deepEqual(projector.projectAgentEvent({ type }), [], type);
  }
  assert.deepEqual(projector.projectAgentEvent({ type: 'something_new' }), []);
  assert.deepEqual(projector.projectAgentEvent({}), []);
});

test('a completed run settles and finishes', () => {
  const projector = new OmpEventProjector();
  assert.deepEqual(projector.projectRunOutcome('completed'), [
    { type: 'agent_settled', aborted: false },
    { type: 'prompt_done' },
  ]);
});

test('an aborted run settles as aborted', () => {
  const projector = new OmpEventProjector();
  assert.deepEqual(projector.projectRunOutcome('aborted'), [
    { type: 'agent_settled', aborted: true },
    { type: 'prompt_done', aborted: true },
  ]);
});

test('a failed run reports the prompt error and still ends the turn', () => {
  const projector = new OmpEventProjector();
  // omp-web's own runtime answers a failed run with these two events and no agent_settled.
  assert.deepEqual(projector.projectRunOutcome('error', 'boom'), [
    { type: 'prompt_error', errorMessage: 'boom' },
    { type: 'prompt_done' },
  ]);
  assert.deepEqual(projector.projectRunOutcome('error'), [
    { type: 'prompt_error', errorMessage: 'The run failed' },
    { type: 'prompt_done' },
  ]);
});

test('a select request keeps its options and drops optionDetails', () => {
  const projector = new OmpEventProjector();
  const request = projector.projectExtensionUiRequest({
    type: 'extension_ui_request',
    id: 'u1',
    method: 'select',
    title: 'Pick',
    options: ['a', 'b'],
    optionDetails: [{ description: 'first' }],
    timeout: 9000,
  });
  assert.deepEqual(request, { type: 'extension_ui_request', id: 'u1', method: 'select', title: 'Pick', options: ['a', 'b'], timeout: 9000 });
});

test('prompt requests keep only the fields the page renders', () => {
  const projector = new OmpEventProjector();
  assert.deepEqual(projector.projectExtensionUiRequest({ type: 'extension_ui_request', id: 'u2', method: 'confirm', title: 'Sure?', message: 'Really', expiresAt: 12 }), {
    type: 'extension_ui_request', id: 'u2', method: 'confirm', title: 'Sure?', message: 'Really', expiresAt: 12,
  });
  const input = projector.projectExtensionUiRequest({ type: 'extension_ui_request', id: 'u3', method: 'input', title: 'Name' });
  assert.equal('placeholder' in input, false);
  const editor = projector.projectExtensionUiRequest({ type: 'extension_ui_request', id: 'u4', method: 'editor', title: 'Edit', prefill: 'x' });
  assert.equal(editor.prefill, 'x');
});

test('notify and status frames survive, with only known notify types', () => {
  const projector = new OmpEventProjector();
  const notify = projector.projectExtensionUiRequest({ type: 'extension_ui_request', id: 'u5', method: 'notify', message: 'hi', notifyType: 'warning' });
  assert.equal(notify.notifyType, 'warning');
  const odd = projector.projectExtensionUiRequest({ type: 'extension_ui_request', id: 'u6', method: 'notify', message: 'hi', notifyType: 'nope' });
  assert.equal('notifyType' in odd, false);
  const status = projector.projectExtensionUiRequest({ type: 'extension_ui_request', id: 'u7', method: 'setStatus', statusKey: 'k', statusText: 'v' });
  assert.equal(status.statusText, 'v');
  const cleared = projector.projectExtensionUiRequest({ type: 'extension_ui_request', id: 'u8', method: 'setStatus', statusKey: 'k' });
  assert.equal('statusText' in cleared, false);
});

test('widget and editor-text frames pass through', () => {
  const projector = new OmpEventProjector();
  const widget = projector.projectExtensionUiRequest({ type: 'extension_ui_request', id: 'u9', method: 'setWidget', widgetKey: 'w', widgetLines: ['a', 2], widgetPlacement: 'belowEditor' });
  assert.deepEqual(widget.widgetLines, ['a']);
  assert.equal(widget.widgetPlacement, 'belowEditor');
  const unknownPlacement = projector.projectExtensionUiRequest({ type: 'extension_ui_request', id: 'u10', method: 'setWidget', widgetKey: 'w', widgetLines: [], widgetPlacement: 'elsewhere' });
  assert.equal('widgetPlacement' in unknownPlacement, false);
  const clearedWidget = projector.projectExtensionUiRequest({ type: 'extension_ui_request', id: 'u10b', method: 'setWidget', widgetKey: 'w' });
  assert.equal('widgetLines' in clearedWidget, false);
  const text = projector.projectExtensionUiRequest({ type: 'extension_ui_request', id: 'u11', method: 'set_editor_text', text: 'draft' });
  assert.equal(text.text, 'draft');
});

test('only the dialog methods wait on an answer', () => {
  for (const method of ['select', 'confirm', 'input', 'editor']) assert.equal(extensionUiAwaitsAnswer(method), true);
  for (const method of ['notify', 'setStatus', 'setWidget', 'set_editor_text', 'setTitle', 'cancel', 'nonsense']) {
    assert.equal(extensionUiAwaitsAnswer(method), false);
  }
});

test('cancel closes the card and page-less methods stay null', () => {
  const projector = new OmpEventProjector();
  assert.deepEqual(projector.projectExtensionUiCancel({ type: 'extension_ui_request', id: 'u12', method: 'cancel' }), { type: 'extension_ui_closed', id: 'u12' });
  assert.equal(projector.projectExtensionUiCancel({ type: 'extension_ui_request', id: 'u12', method: 'select' }), null);
  for (const method of ['ask', 'setTitle', 'open_url']) {
    assert.equal(projector.projectExtensionUiRequest({ type: 'extension_ui_request', id: 'u13', method }), null, method);
  }
  assert.equal(projector.projectExtensionUiRequest({ type: 'extension_ui_request', id: 'u14' }), null);
  assert.equal(projector.projectExtensionUiRequest({ type: 'extension_ui_response', id: 'u14', method: 'select' }), null);
});

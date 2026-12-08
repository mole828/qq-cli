import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { renderToString } from 'ink';
import { nextUiStyle, parseUiStyle, UI_STYLES } from '../src/config.js';
import { resolveUiStyle } from '../src/ui/theme.js';
import { readUiStyleConfig, writeUiStyleConfig } from '../src/ui-config.js';
import { MessageRow as CodexMessageRow } from '../src/ui/codex/MessageRow.js';
import { MessageRow as QoderMessageRow } from '../src/ui/qoder/MessageRow.js';
import { Composer as QoderComposer } from '../src/ui/qoder/Composer.js';
import { MessageRow as ClaudeCodeMessageRow } from '../src/ui/claude_code/MessageRow.js';
import { Composer as ClaudeCodeComposer } from '../src/ui/claude_code/Composer.js';
import { MessageRow as AgyMessageRow } from '../src/ui/agy/MessageRow.js';
import { Composer as AgyComposer } from '../src/ui/agy/Composer.js';
import { EmptyState as AgyEmptyState } from '../src/ui/agy/EmptyState.js';
import { getMessageRowCost } from '../src/ui/message-metrics.js';
import { getComposerRows } from '../src/ui/layout.js';
import { textWidth } from '../src/terminal-text.js';
import type { ChatMessage } from '../src/types.js';

const mine: ChatMessage = {
  id: '1',
  contactId: 42,
  chatType: 'private',
  senderId: 7,
  senderName: 'me',
  content: 'hello world',
  timestamp: 1_700_000_000_000,
  isMine: true,
  segments: [{ type: 'text', data: { text: 'hello world' } }],
};

const rowProps = {
  msg: mine,
  index: 0,
  selfId: 7,
  activeSession: null,
  termWidth: 60,
  imagePreviewHeight: 0,
  imageMode: 'off' as const,
  renderInlineImage: false,
  messageGap: 0,
};

test('parseUiStyle accepts known styles and aliases', () => {
  assert.equal(parseUiStyle(' codex '), 'codex');
  assert.equal(parseUiStyle('QODER'), 'qoder');
  assert.equal(parseUiStyle('claude_code'), 'claude_code');
  assert.equal(parseUiStyle('AGY'), 'agy');
  // Aliases keep older configs and natural spellings working.
  assert.equal(parseUiStyle('classic'), 'codex');
  assert.equal(parseUiStyle('Claude-Code'), 'claude_code');
  assert.equal(parseUiStyle('claude'), 'claude_code');
  assert.equal(parseUiStyle('antigravity'), 'agy');
  assert.equal(parseUiStyle('Antigravity-CLI'), 'agy');
  assert.equal(parseUiStyle('gruvbox'), null);
  assert.equal(parseUiStyle(undefined), null);
});

test('resolveUiStyle prefers flag, then env, then persisted, then agy', () => {
  assert.equal(resolveUiStyle('qoder', 'classic', 'classic'), 'qoder');
  assert.equal(resolveUiStyle(undefined, 'qoder', 'classic'), 'qoder');
  assert.equal(resolveUiStyle(undefined, undefined, 'qoder'), 'qoder');
  assert.equal(resolveUiStyle(undefined, undefined, undefined), 'agy');
  assert.equal(resolveUiStyle(undefined, undefined, 'classic'), 'codex');
  assert.equal(resolveUiStyle('nope', 'nope', 'qoder'), 'qoder');
});

test('ui config round-trips the style and preserves unrelated keys', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qq-cli-config-'));
  process.env.QQ_CLI_CONFIG_DIR = dir;
  try {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ theme: 'x' }), 'utf8');
    assert.equal(readUiStyleConfig(), undefined);
    writeUiStyleConfig('qoder');
    assert.equal(readUiStyleConfig(), 'qoder');
    const saved = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
    assert.deepEqual(saved, { theme: 'x', ui: 'qoder' });
  } finally {
    delete process.env.QQ_CLI_CONFIG_DIR;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('corrupt ui config falls back to no persisted style', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qq-cli-config-'));
  process.env.QQ_CLI_CONFIG_DIR = dir;
  try {
    writeFileSync(join(dir, 'config.json'), '{not json', 'utf8');
    assert.equal(readUiStyleConfig(), undefined);
  } finally {
    delete process.env.QQ_CLI_CONFIG_DIR;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('nextUiStyle cycles through every style', () => {
  assert.deepEqual(UI_STYLES.map((style) => nextUiStyle(style)), ['qoder', 'claude_code', 'agy', 'codex']);
});

test('codex message row keeps the chevron prompt', () => {
  const output = renderToString(<CodexMessageRow {...rowProps} />);
  assert.match(output, /›/);
});

test('qoder message row uses the plain greater-than prompt', () => {
  const output = renderToString(<QoderMessageRow {...rowProps} />);
  assert.match(output, />/);
  assert.ok(!output.includes('›'));
});

const composerProps = {
  parts: [], cursorOffset: 0,
  onChange() {}, onCursorChange() {}, onSubmit() {}, onPaste() { return false; },
  helpMode: false, modalMode: false, forwardMode: false,
  activeSession: { id: 42, type: 'group' as const, name: '开发讨论' },
  statusMsg: '', replyTarget: null, connected: true,
  unreadTotal: 123, mentionTotal: 45, imageMode: 'off' as const,
};

test('qoder composer frames the input without changing its row budget', () => {
  const output = renderToString(<QoderComposer {...composerProps} termWidth={80} />, { columns: 80 });
  const rows = output.split('\n');
  assert.equal(rows.length, 5);
  assert.match(rows[0], /shortcuts/);
  assert.match(rows[1], /─/);
  assert.match(rows[2], />/);
  assert.match(rows[3], /─/);
  assert.match(rows[4], /qq-cli/);
});

test('qoder composer preserves send failures and fits narrow terminals', () => {
  for (const width of [40, 60, 80]) {
    const output = renderToString(
      <QoderComposer {...composerProps} termWidth={width} statusMsg="Send failed: connection closed" />,
      { columns: width }
    );
    assert.match(output, /Send failed/);
    assert.equal(output.split('\n').length, 5);
    for (const row of output.split('\n')) assert.ok(textWidth(row) <= width, `overflow at ${width}: ${row}`);
  }
});

test('qoder composer keeps reply details with large counters', () => {
  const output = renderToString(
    <QoderComposer {...composerProps} termWidth={60}
      replyTarget={{ messageId: '12345', senderName: 'someone', preview: 'message', sessionKey: 'group:42' }} />,
    { columns: 60 }
  );
  assert.match(output, /↳ #12345/);
  assert.match(output, /\[reply\]/);
});

const longText = '这是一个很长的消息，用来测试换行时缩进是否对齐，以及截断是否正常工作 '.repeat(4);
const textMessage = (id: string, senderId: number, text: string): ChatMessage => ({
  id, contactId: 42, chatType: 'group', senderId, senderName: `user-${senderId}`,
  content: text, timestamp: 1_700_000_000_000, isMine: senderId === 7,
  segments: [{ type: 'text', data: { text } }],
});

test('claude_code message rows render exactly the rows the scroll math reserves', () => {
  for (const width of [40, 60, 80, 120]) {
    for (const msg of [
      textMessage('1', 7, 'short'),
      textMessage('2', 7, longText),
      textMessage('3', 9, 'short'),
      textMessage('4', 9, longText),
    ]) {
      const output = renderToString(
        <ClaudeCodeMessageRow {...rowProps} msg={msg} termWidth={width} />,
        { columns: width }
      );
      const rows = output.split('\n');
      const expected = getMessageRowCost(msg, 7, width, 1, 1, 'off', false, 0);
      assert.equal(rows.length, expected, `row count at ${width} for #${msg.id}`);
      for (const row of rows) assert.ok(textWidth(row) <= width, `overflow at ${width}: ${row}`);
    }
  }
});

test('claude_code message rows read like an agent transcript', () => {
  const mineOutput = renderToString(<ClaudeCodeMessageRow {...rowProps} />);
  assert.match(mineOutput, /^> hello world/);
  const other = renderToString(
    <ClaudeCodeMessageRow {...rowProps} msg={textMessage('55', 9, 'ping')} />
  ).split('\n');
  assert.match(other[0], /^● user-9\(#55, \d\d:\d\d\)/);
  assert.match(other[1], /^ {2}⎿ {2}ping/);
});

test('claude_code composer keeps the shared row budget and fits narrow terminals', () => {
  const completion = [{ value: '/help', label: '/help', description: 'help' }];
  for (const width of [40, 60, 80]) {
    for (const [extra, pickerOpen] of [[{}, false], [{ completionItems: completion }, true]] as const) {
      const output = renderToString(
        <ClaudeCodeComposer {...composerProps} {...extra} termWidth={width}
          statusMsg="Send failed: connection closed" />,
        { columns: width }
      );
      const rows = output.split('\n');
      assert.equal(rows.length, getComposerRows(pickerOpen, 1), `rows at ${width}`);
      assert.match(output, /Send failed/);
      assert.match(output, /╭─+╮/);
      for (const row of rows) assert.ok(textWidth(row) <= width, `overflow at ${width}: ${row}`);
    }
  }
});

test('claude_code composer shows the reply target in the footer', () => {
  const output = renderToString(
    <ClaudeCodeComposer {...composerProps} termWidth={60}
      replyTarget={{ messageId: '12345', senderName: 'someone', preview: 'message', sessionKey: 'group:42' }} />,
    { columns: 60 }
  );
  assert.match(output, /\[reply\]/);
  assert.match(output, /replying to #12345/);
});

test('agy message rows render exactly the rows the scroll math reserves', () => {
  for (const width of [40, 60, 80, 120]) {
    for (const msg of [
      textMessage('1', 7, 'short'),
      textMessage('2', 7, longText),
      textMessage('3', 9, 'short'),
      textMessage('4', 9, longText),
    ]) {
      const output = renderToString(
        <AgyMessageRow {...rowProps} msg={msg} termWidth={width} />,
        { columns: width }
      );
      const rows = output.split('\n');
      const expected = getMessageRowCost(msg, 7, width, 1, 1, 'off', false, 0);
      assert.equal(rows.length, expected, `row count at ${width} for #${msg.id}`);
      for (const row of rows) assert.ok(textWidth(row) <= width, `overflow at ${width}: ${row}`);
    }
  }
});

test('agy message rows mirror the Antigravity CLI transcript layout', () => {
  const mineOutput = renderToString(<AgyMessageRow {...rowProps} />);
  assert.match(mineOutput, /^> hello world/);
  const other = renderToString(
    <AgyMessageRow {...rowProps} msg={textMessage('55', 9, 'ping')} />
  ).split('\n');
  assert.match(other[0], /^▸ user-9 \(#55 · \d\d:\d\d\)/);
  assert.match(other[1], /^ {2}ping/);
});

test('agy composer keeps the shared row budget and fits narrow terminals', () => {
  const completion = [{ value: '/help', label: '/help', description: 'help' }];
  for (const width of [40, 60, 80]) {
    for (const [extra, pickerOpen] of [[{}, false], [{ completionItems: completion }, true]] as const) {
      const output = renderToString(
        <AgyComposer {...composerProps} {...extra} termWidth={width}
          statusMsg="Send failed: connection closed" />,
        { columns: width }
      );
      const rows = output.split('\n');
      assert.equal(rows.length, getComposerRows(pickerOpen, 1), `rows at ${width}`);
      assert.match(output, /○ Send failed/);
      assert.match(rows[1], /^─+$/);
      assert.match(rows[2], /> /);
      assert.match(rows[3], /^─+$/);
      assert.match(rows[rows.length - 1], /\? for shortcuts/);
      for (const row of rows) assert.ok(textWidth(row) <= width, `overflow at ${width}: ${row}`);
    }
  }
});

test('agy composer shows the reply target in the footer', () => {
  const output = renderToString(
    <AgyComposer {...composerProps} termWidth={60}
      replyTarget={{ messageId: '12345', senderName: 'someone', preview: 'message', sessionKey: 'group:42' }} />,
    { columns: 60 }
  );
  assert.match(output, /\[reply\]/);
  assert.match(output, /▸ replying to #12345/);
});

test('agy empty state renders banner without overflowing narrow or wide terminals', () => {
  for (const width of [40, 80]) {
    const output = renderToString(
      <AgyEmptyState activeSession={null} connected termWidth={width} />,
      { columns: width }
    );
    assert.match(output, /qq-cli · agy/);
    if (width >= 46) assert.match(output, /[▀▄]/);
    for (const row of output.split('\n')) {
      assert.ok(textWidth(row) <= width, `overflow at ${width}: ${row}`);
    }
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compactCQ, compactMessage } from '../src/message-format.js';
import { setImageFormat } from '../src/image-format.js';
import type { ChatMessage } from '../src/types.js';

function imageMessage(data: Record<string, unknown>): ChatMessage {
  return {
    id: 1,
    contactId: 100,
    chatType: 'group',
    senderId: 2,
    senderName: 'Alice',
    content: '',
    timestamp: 1_000,
    isMine: false,
    segments: [{ type: 'image', data }],
  };
}

test('image format updates the existing linked and plain token for extensionless URLs', () => {
  const url = 'https://example.com/download?id=1&key=2';
  const cq = '[CQ:image,url=https://example.com/download?id=1&amp;key=2]';
  assert.equal(compactCQ(cq), '[image]');
  try {
    for (const format of ['GIF', 'JPEG', 'PNG']) {
      setImageFormat(url, `image/${format.toLowerCase()}`);
      assert.equal(compactCQ(cq), `[image, ${format}]`);
      const linked = compactCQ(cq, { terminalLinks: true });
      assert.ok(linked.includes(`[image, ${format}]`));
      assert.ok(!linked.includes('[image]'));
    }
  } finally {
    setImageFormat(url);
  }
  assert.equal(compactCQ(cq), '[image]');
});

test('sticker image segments render [sticker] and [sticker, FORMAT] across Milky and OneBot v11', () => {
  const url = 'https://example.com/sticker?id=42';
  const milkySticker = imageMessage({ url, sub_type: 'sticker' });
  const ob11NumericSubType = imageMessage({ url, sub_type: 1 });
  const ob11CamelSubType = imageMessage({ url, subType: 1 });
  const genericStickerSummary = imageMessage({ url, sub_type: 'sticker', summary: '[动画表情]' });
  const genericImageSummaryOnSticker = imageMessage({ url, sub_type: 'sticker', summary: '[图片]' });
  const namedStickerSummary = imageMessage({ url, sub_type: 'sticker', summary: '[点赞]' });
  const genericNormalSummary = imageMessage({ url, sub_type: 'normal', summary: '[图片]' });
  const cqSticker = '[CQ:image,url=https://example.com/sticker?id=42,sub_type=1]';

  assert.equal(compactMessage(milkySticker), '[sticker]');
  assert.equal(compactMessage(ob11NumericSubType), '[sticker]');
  assert.equal(compactMessage(ob11CamelSubType), '[sticker]');
  assert.equal(compactMessage(genericStickerSummary), '[sticker]');
  assert.equal(compactMessage(genericImageSummaryOnSticker), '[sticker]');
  assert.equal(compactMessage(namedStickerSummary), '[sticker: 点赞]');
  assert.equal(compactMessage(genericNormalSummary), '[image]');
  assert.equal(compactCQ(cqSticker), '[sticker]');

  try {
    setImageFormat(url, 'image/jpeg');
    assert.equal(compactMessage(milkySticker), '[sticker, JPEG]');
    assert.equal(compactMessage(ob11NumericSubType), '[sticker, JPEG]');
    assert.equal(compactMessage(ob11CamelSubType), '[sticker, JPEG]');
    assert.equal(compactMessage(genericStickerSummary), '[sticker, JPEG]');
    assert.equal(compactMessage(genericImageSummaryOnSticker), '[sticker, JPEG]');
    assert.equal(compactMessage(namedStickerSummary), '[sticker, JPEG]');
    assert.equal(compactMessage(genericNormalSummary), '[image, JPEG]');
    assert.equal(compactCQ(cqSticker), '[sticker, JPEG]');

    const linked = compactMessage(milkySticker, { terminalLinks: true });
    assert.ok(linked.includes('[sticker, JPEG]'));
    assert.ok(!linked.includes('[image, JPEG]'));
  } finally {
    setImageFormat(url);
  }
});

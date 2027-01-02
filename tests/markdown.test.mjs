// The page is JavaScript, so this one runs with Node: node --test tests/markdown.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { render } from '../public/markdown.js';

test('A reply cannot add its own HTML', () => {
  const html = render('<img src=x onerror=alert(1)> [a](javascript:alert(1)) [b](https://x.y/"onclick=1)\n```\n<script>\n```');
  assert.doesNotMatch(html, /<img|<script|href="javascript|"onclick/);
  assert.match(render('**a** `b`\n\n1. x\n2. y'), /<strong>a<\/strong> <code>b<\/code>.*<ol start="1"><li>x/);
});

test('Only real citations become buttons, and code is left alone', () => {
  const html = render('Yes [1, 2]. No [7]. `a[1]` and 【2】 and [1](https://x.y)', [{ n: 1 }, { n: 2 }]);
  assert.equal(html.match(/data-cite/g).length, 3);
  assert.match(html, /No \[7\]/);
  assert.match(html, /<code>a\[1\]<\/code>/);
  assert.match(html, /<a href="https:\/\/x.y"[^>]*>1<\/a>/);
});

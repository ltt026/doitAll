// The page is JavaScript, so this one runs with Node: node --test tests/markdown.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { render } from '../public/markdown.js';

test('A reply cannot add its own HTML', () => {
  const html = render('<img src=x onerror=alert(1)> [a](javascript:alert(1)) [b](https://x.y/"onclick=1)\n```\n<script>\n```');
  assert.doesNotMatch(html, /<img|<script|href="javascript|"onclick/);
  assert.match(render('**a** `b`\n\n1. x\n2. y'), /<strong>a<\/strong> <code>b<\/code>.*<ol start="1"><li>x/);
});

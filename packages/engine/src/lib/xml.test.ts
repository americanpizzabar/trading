import { describe, expect, it } from 'vitest';
import { bloombergFeed } from '../providers/testing';
import { parseRss, plainText } from '../providers/rss';
import { decodeEntities, parseXml, XmlError } from './xml';

describe('parseXml', () => {
  it('reads elements, attributes, CDATA, comments and self-closing tags', () => {
    const root = parseXml('<?xml version="1.0"?><!-- c --><a x="1 &gt; 0" y=\'&#x41;\'><b/>t&amp;1<![CDATA[<raw> & ]]><c:d z="/">v</c:d></a>');
    expect(root).toMatchObject({ name: 'a', attrs: { x: '1 > 0', y: 'A' }, text: 't&1<raw> & ' });
    expect(root.children.map((c) => [c.name, c.attrs, c.text])).toEqual([
      ['b', {}, ''],
      ['c:d', { z: '/' }, 'v'],
    ]);
  });

  it('rejects entity definitions, HTML pages, broken documents and excessive nesting', () => {
    expect(() => parseXml('<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>')).toThrow(XmlError);
    expect(() => parseXml('<!doctype html><html><body>Are you a robot?</body></html>')).toThrow(XmlError);
    expect(() => parseXml('<a><b></a></b>')).toThrow(XmlError);
    expect(() => parseXml('<a><b>')).toThrow(XmlError);
    expect(() => parseXml('<a x="1>')).toThrow(XmlError);
    expect(() => parseXml('')).toThrow(XmlError);
    expect(() => parseXml('<a>'.repeat(100) + '</a>'.repeat(100))).toThrow(XmlError);
  });

  it('decodes character references and leaves unknown or invalid ones as they are', () => {
    expect(decodeEntities('&lt;&#39;&#x27;&quot;&hellip;&#0;&#xD800;')).toBe('<\'\'"&hellip;&#0;&#xD800;');
  });
});

describe('parseRss', () => {
  it('reads channel and item fields without mixing in the image title', () => {
    const feed = parseRss(
      bloombergFeed([
        { guid: 'AAA', title: 'Stocks &amp; Bonds Rise', description: '<p>First line.</p>\n<p>Second &quot;line&quot;.</p>', pubDate: 'Sun, 27 Dec 2026 05:00:00 GMT' },
        { guid: 'BBB', title: 'No date', pubDate: 'not a date' },
      ]),
    );
    expect(feed.title).toBe('Bloomberg Markets');
    expect(feed.copyright).toBe('Copyright 2026 BLOOMBERG L.P. ALL RIGHTS RESERVED');
    expect(feed.items).toEqual([
      {
        title: 'Stocks & Bonds Rise',
        description: 'First line. Second "line".',
        link: 'https://www.bloomberg.com/news/articles/2026-12-27/aaa',
        guid: 'AAA',
        publishedAt: Date.UTC(2026, 11, 27, 5),
      },
      expect.objectContaining({ guid: 'BBB', publishedAt: null }),
    ]);
  });

  it('rejects documents that are not RSS', () => {
    expect(() => parseRss('<feed><entry/></feed>')).toThrow(XmlError);
  });

  it('strips markup from text but keeps comparison signs', () => {
    expect(plainText('A <b>bold</b> move: 3 < 5 &amp; 7 > 6')).toBe('A bold move: 3 < 5 & 7 > 6');
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { blockingIssues, checkArticleQuality, newBlockingIssues, qualityGateMode, titleSimilarity, type GateArticle } from './quality-gate.js';

const filler = (seed: string) => Array.from({ length: 170 }, (_, i) => `${seed}${i}`).join(' ');

const good: GateArticle = {
  title: 'How to add testers to a closed test',
  slug: 'add-testers-closed-test',
  description: 'Add testers by email list or Google Group.',
  seoTitle: 'Add Testers to a Google Play Closed Test',
  seoDescription: 'Add testers to your Google Play closed test by email list or Google Group, and fix the problems that stop them joining.',
  coverImage: 'https://assets.example.test/a.png',
  content: `<h2>Before you start</h2><p>Google Play requires 12 testers for 14 days. ${filler('alpha')}</p>
    <p>See <a href="https://support.google.com/googleplay/android-developer/answer/9845334">Google’s testing guide</a>.</p>
    <h2>Add an email list</h2><p>${filler('beta')}</p>
    <p>Read <a href="/google-play-12-testers">the 12 tester rule</a> and <a href="/pricing">what we charge</a>.</p>`,
};
const codes = (article: Partial<GateArticle>, published: { slug: string; title: string }[] = []) =>
  checkArticleQuality({ ...good, ...article }, published).map((issue) => issue.code);
const withText = (sentence: string) => codes({ content: `${good.content}<p>${sentence}</p>` });

describe('checkArticleQuality', () => {
  it('passes a sourced, structured article', () => {
    assert.deepEqual(codes({}), []);
  });

  it('blocks promises of approval but allows the honest statement', () => {
    assert.ok(withText('We guarantee production access for every app.').includes('approval_guarantee'));
    assert.ok(!withText('No service can guarantee production access.').includes('approval_guarantee'));
    assert.ok(!withText('Does Fast Testers guarantee approval?').includes('approval_guarantee'));
  });

  it('blocks unsupported rates and customer counts', () => {
    assert.ok(withText('Fast Testers has a 99.9% success rate.').includes('unsupported_rate'));
    assert.ok(withText('We have helped 1,500+ apps this year.').includes('unsupported_customer_count'));
  });

  it('blocks our service numbers presented as the Google rule', () => {
    assert.ok(withText('Google requires 15 testers.').includes('wrong_google_rule'));
    assert.ok(!withText('Google requires 12 testers for 14 days.').includes('wrong_google_rule'));
  });

  it('blocks editor notes, placeholders, full pages and extra H1s', () => {
    assert.ok(withText('Prior sections remain unchanged.').includes('editor_note'));
    assert.ok(codes({ content: `<head><link rel="canonical" href="https://yourdomain.com/x"></head>${good.content}` }).includes('full_web_page'));
    assert.ok(codes({ content: `<h1>Title</h1>${good.content}` }).includes('extra_h1'));
  });

  it('blocks Google rules without an official source', () => {
    assert.ok(codes({ content: good.content.replace('https://support.google.com/googleplay', 'https://example.test') }).includes('missing_official_source'));
  });

  it('blocks thin, repeated and duplicate articles', () => {
    assert.ok(codes({ content: '<h2>A</h2><p>Short.</p>' }).includes('too_thin'));
    const paragraph = `<p>${filler('gamma')}</p>`;
    assert.ok(codes({ content: good.content + paragraph + paragraph }).includes('repeated_paragraph'));
    assert.ok(codes({}, [{ slug: 'other', title: 'How to Add Testers to a Closed Test (2026)' }]).includes('duplicate_topic'));
    assert.ok(!codes({}, [{ slug: good.slug, title: good.title }]).includes('duplicate_topic'));
  });

  it('only warns about search listing details', () => {
    const issues = checkArticleQuality({ ...good, seoDescription: null, coverImage: null });
    assert.deepEqual(blockingIssues(issues), []);
    assert.deepEqual(issues.map((issue) => issue.code), ['meta_description', 'missing_cover']);
  });
});

describe('newBlockingIssues', () => {
  it('lets an edit through when the problem was already there', () => {
    const old = checkArticleQuality({ ...good, content: `<h1>Old</h1>${good.content}` });
    const same = checkArticleQuality({ ...good, content: `<h1>Old</h1>${good.content}<p>Fixed typo.</p>` });
    const worse = checkArticleQuality({ ...good, content: `<h1>Old</h1>${good.content}<p>We guarantee approval.</p>` });
    assert.deepEqual(newBlockingIssues(old, same), []);
    assert.deepEqual(newBlockingIssues(old, worse).map((issue) => issue.code), ['approval_guarantee']);
  });
});

describe('helpers', () => {
  it('compares titles by meaning, not by year or filler words', () => {
    assert.equal(titleSimilarity('Closed testing guide', 'The Closed Testing Guide 2026'), 1);
    assert.equal(titleSimilarity('Closed testing', 'App icons'), 0);
  });
  it('blocks unless told otherwise', () => {
    assert.equal(qualityGateMode(''), 'block');
    assert.equal(qualityGateMode('warn'), 'warn');
    assert.equal(qualityGateMode('off'), 'off');
  });
});

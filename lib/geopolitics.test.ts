import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeHeadlineSentiment,
  classifyConfirmationStatus,
  computeCombinedAlertScore,
  getCountryProfile,
  getGoogleNewsEditionParams,
  isConfirmedEvent,
  parseContactsFile,
  scoreGeopoliticalEvents,
  type RawGeoArticle,
} from './geopolitics';

test('scoreGeopoliticalEvents deduplicates headlines and weights conflict terms + recency', () => {
  const now = 1700000000000;
  const articles: RawGeoArticle[] = [
    {
      title: 'Taiwan Strait missile drill triggers airspace alert near Taipei',
      url: 'https://example.com/1',
      source: 'Reuters',
      publishedAtMs: now - 30 * 60 * 1000, // 30m ago
      origin: 'GDELT',
    },
    {
      // Duplicate title variant should be deduplicated
      title: 'Taiwan Strait missile drill triggers airspace alert near Taipei!',
      url: 'https://example.com/2',
      source: 'AP',
      publishedAtMs: now - 25 * 60 * 1000,
      origin: 'GOOGLE_NEWS_RSS',
    },
    {
      title: 'Naval blockade contingency review reported in Taiwan defense briefing',
      url: 'https://example.com/3',
      source: 'BBC',
      publishedAtMs: now - 60 * 60 * 1000,
      origin: 'GDELT',
    },
  ];

  const assessment = scoreGeopoliticalEvents(articles, 'TW', now);
  assert.equal(assessment.countryCode, 'TW');
  assert.equal(assessment.matchedCount, 2); // deduplicated
  assert.ok(assessment.newsScore > 0.5, `Expected newsScore > 0.5, got ${assessment.newsScore}`);
  assert.ok(assessment.topThemes.includes('missile') || assessment.topThemes.includes('airspace'));
});

test('analyzeHeadlineSentiment distinguishes escalation vs stabilizing headlines for any country', () => {
  const saudiProfile = getCountryProfile('Saudi Arabia');
  assert.equal(saudiProfile.name, 'Saudi Arabia');

  const escalation = analyzeHeadlineSentiment(
    'Missile strike and naval blockade alert near Saudi Arabia port',
    'Saudi Arabia'
  );
  assert.equal(escalation.countryMatched, true);
  assert.equal(escalation.sentimentLabel, 'ESCALATION');
  assert.ok(escalation.rawScore >= 0.7);

  const stable = analyzeHeadlineSentiment(
    'Ceasefire peace accord stabilizes regional shipping lane',
    'Saudi Arabia'
  );
  assert.equal(stable.sentimentLabel, 'STABLE');
  assert.ok(stable.rawScore < escalation.rawScore);
});

test('computeCombinedAlertScore strictly applies 65/35 weights, threshold trigger, and driver classification', () => {
  const low = computeCombinedAlertScore(0.2, 0.2, 0.7);
  assert.ok(Math.abs(low.combinedScore - 0.2) < 1e-6);
  assert.equal(low.isCritical, false);
  assert.equal(low.driver, 'Baseline Nominal');

  const newsShock = computeCombinedAlertScore(0.25, 0.85, 0.72);
  assert.equal(newsShock.driver, 'News-Driven Shock');

  const exact = computeCombinedAlertScore(0.8, 0.6, 0.72);
  // 0.65 * 0.8 + 0.35 * 0.6 = 0.52 + 0.21 = 0.73
  assert.ok(Math.abs(exact.marketContribution - 0.52) < 1e-6);
  assert.ok(Math.abs(exact.newsContribution - 0.21) < 1e-6);
  assert.ok(Math.abs(exact.combinedScore - 0.73) < 1e-6);
  assert.equal(exact.isCritical, true);
  assert.equal(exact.severity, 'CRITICAL');
  assert.equal(exact.driver, 'Combined RVOL + News Shock');
});

test('parseContactsFile parses both vCard (.vcf) and CSV contacts cleanly', () => {
  const vcf = `BEGIN:VCARD
FN:Commander Elena Vance
EMAIL:elena@example.org
TEL:+1-555-0192
END:VCARD
BEGIN:VCARD
FN:Marcus Chen
EMAIL:mchen@example.org
END:VCARD`;

  const vcfContacts = parseContactsFile(vcf, 'emergency.vcf');
  assert.equal(vcfContacts.length, 2);
  assert.equal(vcfContacts[0].name, 'Commander Elena Vance');
  assert.equal(vcfContacts[0].email, 'elena@example.org');
  assert.equal(vcfContacts[0].phone, '+1-555-0192');

  const csv = `Name,Email,Phone
Sarah Connor,sarah@example.org,+1-555-0144
David Ross,dross@example.org,+1-555-0188`;

  const csvContacts = parseContactsFile(csv, 'contacts.csv');
  assert.equal(csvContacts.length, 2);
  assert.equal(csvContacts[1].name, 'David Ross');
  assert.equal(csvContacts[1].email, 'dross@example.org');
});

test('excludes confirmed/settled and multi-outlet dispatches while keeping unconfirmed predictive signals and country editions', () => {
  const now = 1700000000000;
  assert.equal(isConfirmedEvent('Officials confirm defense treaty signed into law', 1), true);
  assert.equal(isConfirmedEvent('Multi-outlet dispatch', 2), true);
  const predictive = classifyConfirmationStatus('Japan energy ministry may expand solar grid reserve ahead of talks', 1);
  assert.equal(predictive.isConfirmed, false);
  assert.equal(predictive.isPredictiveSignal, true);

  const jpEdition = getGoogleNewsEditionParams('Japan');
  assert.equal(jpEdition.gl, 'JP');

  const assessment = scoreGeopoliticalEvents(
    [
      {
        title: 'Officials confirm Japan energy bill signed into law',
        url: 'https://example.com/confirmed-1',
        source: 'Wire A',
        publishedAtMs: now - 600_000,
        origin: 'GOOGLE_NEWS_RSS',
        corroborations: 1,
      },
      {
        title: 'Japan grid operator warns solar reserve could tighten amid talks',
        url: 'https://example.com/pred-1',
        source: 'NHK World',
        publishedAtMs: now - 300_000,
        origin: 'NHK_WORLD',
        corroborations: 1,
      },
      {
        title: 'Multi-outlet report on port traffic',
        url: 'https://example.com/confirmed-2',
        source: 'BBC',
        publishedAtMs: now - 300_000,
        origin: 'BBC_WORLD',
        corroborations: 3,
      },
    ],
    'Japan',
    now
  );

  assert.equal(assessment.excludedConfirmedCount, 2);
  assert.equal(assessment.matchedCount, 1);
  assert.equal(assessment.events[0].title, 'Japan grid operator warns solar reserve could tighten amid talks');
});

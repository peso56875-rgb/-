import assert from 'node:assert/strict';
import test from 'node:test';
import { hasArabic, splitForProvider, translateOnDevice, translateExternally } from '../public/translation.js';

const bytes = text => new TextEncoder().encode(text).length;
const payload = (translatedText, responseStatus = 200) => Response.json({ responseData: { translatedText }, responseStatus });

test('recognizes Arabic letters but not punctuation or digits alone', () => {
  assert.equal(hasArabic('ممكن نستخدم Figma؟'), true);
  assert.equal(hasArabic('Hello ١٢٣؟'), false);
  assert.equal(hasArabic(''), false);
});

test('keeps short inputs together and splits long UTF-8 inputs without losing letters', () => {
  const short = 'ممكن نتكلم بكرة؟ طيب، أنا هبعت الرسالة.';
  assert.deepEqual(splitForProvider(short), [short]);
  const long = 'إزيّك؟ أخبارك إيه النهارده؟ '.repeat(28) + 'م'.repeat(320) + '🌿';
  const chunks = splitForProvider(long);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every(chunk => bytes(chunk) <= 500));
  assert.equal(chunks.join('').replace(/\s/gu, ''), long.replace(/\s/gu, ''));
  assert.deepEqual(splitForProvider('      '), []);
  assert.throws(() => splitForProvider(short, 3), RangeError);
});

test('translates via the on-device API and releases the browser translator', async t => {
  const original = globalThis.Translator;
  t.after(() => { globalThis.Translator = original; });
  let destroyed = false;
  globalThis.Translator = {
    async availability(options) {
      assert.deepEqual(options, { sourceLanguage: 'ar', targetLanguage: 'en' });
      return 'available';
    },
    async create() {
      return {
        async translate(text) {
          assert.equal(text, 'صباح الخير');
          return ' Good morning ';
        },
        destroy() { destroyed = true; },
      };
    },
  };
  assert.equal(await translateOnDevice('صباح الخير'), 'Good morning');
  assert.equal(destroyed, true);
  globalThis.Translator.availability = async () => 'unavailable';
  assert.equal(await translateOnDevice('صباح الخير'), null);
});

test('sends only the needed fields to the translation service without cache or cookies', async () => {
  const result = await translateExternally('ممكن نأجل الاجتماع؟', {
    async fetcher(url, options) {
      assert.equal(url.origin, 'https://api.mymemory.translated.net');
      assert.equal(url.searchParams.get('q'), 'ممكن نأجل الاجتماع؟');
      assert.equal(url.searchParams.get('langpair'), 'ar|en');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.cache, 'no-store');
      assert.equal(options.referrerPolicy, 'no-referrer');
      return payload('Let&#39;s postpone &amp; reschedule.');
    },
  });
  assert.equal(result, "Let's postpone & reschedule.");
});

test('rejects quota errors and empty, invalid or untranslated responses', async () => {
  const translate = fetcher => translateExternally('صباح الخير', { fetcher });
  await assert.rejects(translate(async () => new Response(null, { status: 429 })), /RATE_LIMIT/);
  await assert.rejects(translate(async () => payload('Quota reached', 429)), /RATE_LIMIT/);
  await assert.rejects(translate(async () => Response.json({})), /PROVIDER_ERROR/);
  await assert.rejects(translate(async () => payload('صباح الخير')), /EMPTY_TRANSLATION/);
  await assert.rejects(translate(async () => payload('   ')), /EMPTY_TRANSLATION/);
});

test('does not send a request after the user cancels', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(translateExternally('صباح الخير', {
    signal: controller.signal,
    fetcher: () => assert.fail('Provider should not have been called'),
  }), { name: 'AbortError' });
});

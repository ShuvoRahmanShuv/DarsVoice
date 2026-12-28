import assert from 'node:assert/strict';
import path from 'node:path';
import { IslamicKBRetriever, normalizeArabic } from '../server/kb-retriever.mjs';

const kb = new IslamicKBRetriever(path.join(process.cwd(), 'knowledge-base'));

assert.ok(kb.books.length >= 20, 'Expected >=20 verified classical books');
assert.ok(kb.scholars.length >= 25, 'Expected >=25 verified scholars');
assert.ok(kb.glossary.length >= 50, 'Expected >=50 verified glossary entries');
assert.equal(normalizeArabic('التَّوْحِيدُ وَالشِّرْكُ'), 'التوحيد والشرك');

const t0 = performance.now();
const hits = kb.retrieve(
  'قال شيخ الإسلام ابن تيمية في العقيدة الواسطية في توحيد الأسماء والصفات من غير تحريف ولا تعطيل',
  6
);
const elapsedMs = performance.now() - t0;

const ids = hits.map((h) => h.id);
assert.ok(ids.includes('ibn_taymiyyah'), `Expected ibn_taymiyyah in ${ids}`);
assert.ok(ids.includes('al_aqidah_al_wasitiyyah'), `Expected al_aqidah_al_wasitiyyah in ${ids}`);
assert.ok(ids.includes('tawheed_al_asma_wal_sifat'), `Expected tawheed_al_asma_wal_sifat in ${ids}`);

const bnCtx = kb.formatCompactContext('فإن أعظم ما أمر الله به هو التوحيد وأعظم ما نهى عنه الشرك', 'bn', 4);
assert.ok(bnCtx.includes('তাওহীদ'));
assert.ok(bnCtx.includes('শিরক'));
assert.ok(bnCtx.length < 700, `Expected compact context (<700 chars), got ${bnCtx.length}`);

console.log(
  `PASS  Stage 2 JS IslamicKBRetriever (${kb.documents.length} docs, lookup=${elapsedMs.toFixed(2)} ms, hits=${ids.join(', ')})`
);

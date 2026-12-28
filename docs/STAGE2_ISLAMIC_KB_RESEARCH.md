# Stage 2 — Islamic Classical Knowledge Base Research & Provenance

> **Project:** DarsVoice — Real-Time Islamic Lecture Voice Translator  
> **Scope:** Source-verified classical Arabic books, scholars, terminology, and selective retrieval architecture for Al-Masjid al-Haram (`@twjehdm`) and Al-Masjid an-Nabawi (`@wmngovksa`) lectures (Duroos).  
> **Copyright Policy:** Strict zero-piracy, zero copyrighted-translation scraping. Only classical public-domain bibliographic metadata, lawful open digital references, and originally authored DarsVoice Arabic–English–Bengali terminology definitions are stored.

---

## 1. Architectural Principle: Selective Retrieval, Not Giant Prompts

Dumping entire classical books or giant glossaries into a system prompt destroys real-time latency, exhausts Free Tier token budgets (`20,000 TPM` on `gemini-4-live-translate`), and degrades LLM focus.

DarsVoice Stage 2 solves this via a **structured, normalized local Islamic Knowledge Base** (`knowledge-base/`) paired with a **sub-millisecond selective retriever** (`research/kb_retriever.py` and `server/kb-retriever.mjs`):

1. **Arabic Text Normalization:** Strips diacritics (*tashkeel/harakat*) and *tatweel*, unifies *alef* variants (`آ / أ / إ / ٱ → ا`), *ya/alef-maqsura* (`ى → ي`), *ta-marbuta* (`ة → ه`), and stems common proclitics (`و، ف، ب، ل، ك، ال`) so ASR output without diacritics matches classical diacritized entries cleanly.
2. **IDF-Weighted Exact Phrase + Token Retrieval:** Scores multi-word classical phrases (e.g., *بأسمائه الحسنى وصفاته العليا*, *في الصحيحين*, *قال المصنف رحمه الله*) highest, returning **only the top 5–6 matching entries** (~460 characters / ~110–130 tokens) per active spoken segment.
3. **Measured Local CPU Speed (HP EliteBook 840 G6, Intel i5-8265U, Python 3.12):**
   - Index size: **125 verified documents** (20 classical works + 26 classical/Haramain scholars + 56 core terminology & Qur'an/Hadith expressions + 23 scholar/book aliases).
   - Index load time: **`6.29 ms`**
   - Average per-segment lookup latency: **`0.691 ms`** (max `0.851 ms`)
   - ASR Custom Vocabulary export: **100 prioritized Arabic terms** (optimal limit per `gemini-transcribe-live-1` official docs).

---

## 2. Source-Verified Classical Book Catalog (`knowledge-base/books.json`)

Every work below has verified authorship, Arabic title, Hijri/Gregorian death dates, recognized critical print editions, and lawful open digital provenance.

### A. Aqidah & Manhaj
| Book (Arabic) | Transliteration | Author (Death Date) | Verified Critical Editions | Lawful Digital Provenance |
| :--- | :--- | :--- | :--- | :--- |
| كتاب التوحيد الذي هو حق الله على العبيد | *Kitab al-Tawheed* | Imam Muhammad ibn 'Abd al-Wahhab (d. 1206 AH / 1792 CE) | Dr. Dughash al-'Ajmi (Maktabat Ahl al-Athar); Saudi Ministry of Islamic Affairs standard printings | Al-Maktaba al-Shamela (public-domain classical *matn*), IslamHouse |
| الأصول الثلاثة وأدلتها | *Al-Usool al-Thalatha* | Imam Muhammad ibn 'Abd al-Wahhab (d. 1206 AH / 1792 CE) | Ministry of Islamic Affairs (Riyadh); Dar al-Qasim / Dar al-Sumay'i | Al-Maktaba al-Shamela, IslamHouse |
| كشف الشبهات | *Kashf al-Shubuhat* | Imam Muhammad ibn 'Abd al-Wahhab (d. 1206 AH / 1792 CE) | Ministry of Islamic Affairs; Dar al-Thurayya | Al-Maktaba al-Shamela, IslamHouse |
| العقيدة الواسطية | *Al-'Aqidah al-Wasitiyyah* | Shaykh al-Islam Ibn Taymiyyah (d. 728 AH / 1328 CE) | *Majmu' al-Fatawa* Vol. 3 (King Fahd Complex); ed. Ashraf ibn 'Abd al-Maqsud (Adwa' al-Salaf) | Al-Maktaba al-Shamela |
| شرح أصول اعتقاد أهل السنة والجماعة | *Sharh Usul I'tiqad Ahl al-Sunnah* | Imam Hibat Allah al-Lalaka'i (d. 418 AH / 1027 CE) | Ed. Dr. Ahmad ibn Sa'd al-Ghamidi (Dar Taybah, Riyadh, 9 vols.) | Al-Maktaba al-Shamela |
| شرح السنة | *Sharh al-Sunnah* | Imam al-Hasan ibn 'Ali al-Barbahari (d. 329 AH / 941 CE) | Ed. Khalid ibn Qasim al-Raddadi (Maktabat al-Ghuraba' al-Athariyyah, Madinah) — *disambiguated from al-Muzani (d. 264 AH) and al-Baghawi (d. 516 AH)* | Al-Maktaba al-Shamela |
| الشريعة | *Al-Shari'ah* | Imam Abu Bakr Muhammad al-Ajurri (d. 360 AH / 970 CE) | Ed. Dr. 'Abdullah ibn 'Umar al-Dumayji (Dar al-Watan, Riyadh, 6 vols.) | Al-Maktaba al-Shamela |

### B. Hadith & Mustalah al-Hadith
| Book (Arabic) | Transliteration | Author (Death Date) | Verified Critical Editions | Lawful Digital Provenance |
| :--- | :--- | :--- | :--- | :--- |
| الجامع المسند الصحيح (صحيح البخاري) | *Sahih al-Bukhari* | Imam Muhammad ibn Isma'il al-Bukhari (d. 256 AH / 870 CE) | Al-Sultaniyyah (Bulaq 1311 AH) / Dar Tawq al-Najah with M. F. 'Abd al-Baqi numbering (1–7563) | Sunnah.com, Al-Maktaba al-Shamela |
| المسند الصحيح (صحيح مسلم) | *Sahih Muslim* | Imam Muslim ibn al-Hajjaj (d. 261 AH / 875 CE) | Ed. Muhammad Fu'ad 'Abd al-Baqi (Dar Ihya' al-Turath al-'Arabi, 5 vols.; 3033 main numbers) | Sunnah.com, Al-Maktaba al-Shamela |
| رياض الصالحين | *Riyad al-Salihin* | Imam Yahya ibn Sharaf al-Nawawi (d. 676 AH / 1277 CE) | Ed. Dr. Mahir al-Fahl (Dar Ibn Kathir) / Shu'ayb al-Arna'ut (Mu'assasat al-Risalah) | Sunnah.com, Al-Maktaba al-Shamela |
| جامع العلوم والحكم | *Jami' al-'Ulum wal-Hikam* | Al-Hafiz Ibn Rajab al-Hanbali (d. 795 AH / 1393 CE) | Ed. Shu'ayb al-Arna'ut & Ibrahim Bajis (Mu'assasat al-Risalah, 2 vols.); Tariq 'Awad Allah (Dar Ibn al-Jawzi) | Al-Maktaba al-Shamela |
| فتح الباري بشرح صحيح البخاري | *Fath al-Bari* | Al-Hafiz Ibn Hajar al-'Asqalani (d. 852 AH / 1449 CE) | Al-Matba'ah al-Salafiyyah (Cairo, 13 vols. + *Hady al-Sari*, supervised by M. al-Khatib, notes by Shaykh Ibn Baz) | Al-Maktaba al-Shamela |
| نخبة الفكر وشرحها نزهة النظر | *Nukhbat al-Fikar & Nuzhat al-Nazar* | Al-Hafiz Ibn Hajar al-'Asqalani (d. 852 AH / 1449 CE) | Ed. 'Abdullah al-Ruhayli (Riyadh) / Nur al-Din 'Itr | Al-Maktaba al-Shamela |
| المنظومة البيقونية | *Al-Manzumah al-Bayquniyyah* | 'Umar (or Taha) al-Bayquni (d. ~1080 AH / 1669 CE) | Standard 34-line classical *matn* widely taught in Haramain sessions | Al-Maktaba al-Shamela |

### C. Tafsir, Fiqh & Usul al-Fiqh
| Book (Arabic) | Domain | Author (Death Date) | Verified Editions & Lawful Sources |
| :--- | :--- | :--- | :--- |
| تفسير القرآن العظيم (تفسير ابن كثير) | Tafsir | Al-Hafiz Ibn Kathir (d. 774 AH / 1373 CE) | Ed. Sami al-Salamah (Dar Taybah, 8 vols.); Shamela / KSU Ayat |
| تيسير الكريم الرحمن (تفسير السعدي) | Tafsir | Shaykh 'Abd al-Rahman al-Sa'di (d. 1376 AH / 1956 CE) | Ed. 'Abd al-Rahman al-Luwaihiq (Mu'assasat al-Risalah); KSU Ayat |
| بلوغ المرام من أدلة الأحكام | Fiqh / Hadith | Al-Hafiz Ibn Hajar al-'Asqalani (d. 852 AH / 1449 CE) | Ed. Samir al-Zuhayri (Dar al-Falaq); Sunnah.com / Shamela |
| زاد المستقنع في اختصار المقنع | Fiqh | Sharaf al-Din al-Hajjawi (d. 968 AH / 1560 CE) | Ed. Dr. 'Abd al-Muhsin al-'Askar (Dar al-Watan); Shamela |
| الورقات في أصول الفقه | Usul al-Fiqh | Imam al-Haramayn al-Juwayni (d. 478 AH / 1085 CE) | Classical *matn* with al-Mahalli commentary; Shamela |
| الأصول من علم الأصول | Usul al-Fiqh | Shaykh Muhammad ibn Salih al-'Uthaymeen (d. 1421 AH / 2001 CE) | Official Charitable Foundation edition (`binothaimeen.net`) |

---

## 3. Terminology Schema, Scholarly Nuance & *Ikhtilaf* Safeguards

Every entry in [knowledge-base/glossary.json](file:///c:/Shuv/Antigravity/DarsVoice/knowledge-base/glossary.json) stores:
- `arabic`, `transliteration`, `english`, `bengali`, `explanation`, `source_reference`, `confidence`, and `alternatives`.

**Disputed / Context-Sensitive Terminology Policy (Zero Silent Bias):**
- **`السنة` (al-Sunnah):** Notes all three classical usages — Aqidah (opposed to *bid'ah*), Hadith (Prophetic sayings/actions/approvals), and Fiqh (recommended act) — instructing the translator to preserve the speaker's exact context.
- **`الواجب` (al-Wajib):** Explicitly notes the majority (*jumhur*) equivalence with *fard* alongside the Hanafi distinction (*fard* vs *wajib*) so lectures citing comparative fiqh are translated faithfully.
- **`المكروه` (al-Makruh):** Notes both later juristic usage ("disliked") and early Salaf / Imam Ahmad usage (often denoting prohibition).
- **`البدعة` (al-Bid'ah):** Preserves the speaker's exact legal vs linguistic framing without inserting independent commentary.
- **`بأسمائه الحسنى وصفاته العليا`:** Explicitly anchors English to *"by His Most Beautiful Names and Most Lofty Attributes"* and Bengali to *"তাঁর সুন্দরতম নামসমূহ এবং সর্বোচ্চ গুণাবলীর ওসীলায়"* — directly fixing the Stage 1 live simultaneous drift (*"by His fine names"*).

---

## 4. Files Produced for Stage 2

- [knowledge-base/books.json](file:///c:/Shuv/Antigravity/DarsVoice/knowledge-base/books.json) — 20 verified primary classical works across 6 Islamic disciplines.
- [knowledge-base/scholars.json](file:///c:/Shuv/Antigravity/DarsVoice/knowledge-base/scholars.json) — 26 classical Imams and contemporary Haramain scholars (Arabic aliases, EN & BN spellings, Hijri/CE dates).
- [knowledge-base/glossary.json](file:///c:/Shuv/Antigravity/DarsVoice/knowledge-base/glossary.json) — 56 verified Arabic–English–Bengali terminology & scholarly expression entries.
- [knowledge-base/quran-hadith-rules.json](file:///c:/Shuv/Antigravity/DarsVoice/knowledge-base/quran-hadith-rules.json) — 7 non-negotiable translation fidelity rules.
- [research/kb_retriever.py](file:///c:/Shuv/Antigravity/DarsVoice/research/kb_retriever.py) & [server/kb-retriever.mjs](file:///c:/Shuv/Antigravity/DarsVoice/server/kb-retriever.mjs) — Identical zero-dependency selective retrievers for both Colab AI Lab research and DarsVoice Node/Cloudflare Workers production.

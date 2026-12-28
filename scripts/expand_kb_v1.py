"""
Expands DarsVoice's Stage 2 Islamic Knowledge Base (`knowledge-base/*.json`) for V1
using strictly verified classical & contemporary Islamic scholarship across:
  - Aqidah, Tawheed & Manhaj (all 18 required works + core Salaf treatises)
  - Hadith Primary Collections, Commentaries (explicitly distinguished from primary texts
    and with accurate madhhab/tradition attribution) & Mustalah al-Hadith
  - Tafsir & Qur'anic Sciences
  - Fiqh & Usul al-Fiqh
  - Classical Arabic Grammar & Lexicography (all 8 requested works)
  - Contemporary Scholars (incl. Shaykh 'Abd al-Muhsin al-'Abbad)
  - Critical Protected Islamic Terminology & Classical Syntax/Grammar entries

Preserves all existing IDs and entries so all Stage 2/3 tests remain 100% green.
"""

from __future__ import annotations

import json
from pathlib import Path

KB_DIR = Path(__file__).resolve().parents[1] / "knowledge-base"

NEW_BOOKS = [
    # --- A. Aqidah, Tawheed & Manhaj ---
    {
        "id": "kitab_al_sunnah_abdullah",
        "domain": "Aqidah",
        "work_type": "primary_classical_text",
        "arabic_title": "كتاب السنة لعبد الله بن الإمام أحمد",
        "transliteration": "Kitab al-Sunnah ('Abdullah ibn Ahmad ibn Hanbal)",
        "english_title": "Kitab al-Sunnah (by 'Abdullah ibn Ahmad ibn Hanbal)",
        "bengali_title": "কিতাবুস সুন্নাহ (আবদুল্লাহ ইবনু ইমাম আহমাদ)",
        "author_id": "abdullah_ibn_ahmad",
        "author_arabic": "أبو عبد الرحمن عبد الله بن الإمام أحمد بن حنبل الشيباني",
        "author_death_ah": 290,
        "author_death_ce": 903,
        "verified_editions": [
            "Edited by Dr. Muhammad ibn Sa'id al-Qahtani (Dar Ibn al-Qayyim, Dammam, 2 vols.)",
            "Note: Contains narrations attributed to Imam Ahmad and early Salaf; Hadith scholars grade individual isnads separately."
        ],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws — public-domain classical Arabic text)"],
        "copyright_status": "Classical Arabic text is public domain; modern editorial apparatus belongs to its publisher."
    },
    {
        "id": "as_sunnah_al_khallal",
        "domain": "Aqidah",
        "work_type": "primary_classical_text",
        "arabic_title": "السنة لأبي بكر الخلال",
        "transliteration": "Al-Sunnah (Abu Bakr al-Khallal)",
        "english_title": "Al-Sunnah (by Abu Bakr al-Khallal)",
        "bengali_title": "আস-সুন্নাহ (আবূ বকর আল-খাল্লাল)",
        "author_id": "al_khallal",
        "author_arabic": "الإمام أبو بكر أحمد بن محمد بن هارون الخلال",
        "author_death_ah": 311,
        "author_death_ce": 923,
        "verified_editions": [
            "Edited by Dr. 'Atiyyah al-Zahrani (Dar al-Rayah, Riyadh, 7 vols. from the extant British Library manuscript)"
        ],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "al_ibanah_al_kubra",
        "domain": "Aqidah",
        "work_type": "primary_classical_text",
        "arabic_title": "الإبانة الكبرى (الإبانة عن شريعة الفرقة الناجية)",
        "transliteration": "Al-Ibanah al-Kubra (Ibn Battah al-'Ukbari)",
        "english_title": "Al-Ibanah al-Kubra (by Ibn Battah)",
        "bengali_title": "আল-ইবানাতুল কুবরা (ইবনু বাত্তাহ)",
        "author_id": "ibn_battah",
        "author_arabic": "الإمام أبو عبد الله عبيد الله بن محمد بن بطة العكبري",
        "author_death_ah": 387,
        "author_death_ce": 997,
        "verified_editions": [
            "Edited by Rida Mu'ti, 'Uthman al-Athbuyi, Yusuf al-Wabil, and others (Dar al-Rayah, Riyadh, 9 vols.)",
            "Note: Distinguish from his shorter treatise Al-Ibanah al-Sughra and from al-Ash'ari's Al-Ibanah."
        ],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "kitab_al_tawhid_ibn_khuzaymah",
        "domain": "Aqidah",
        "work_type": "primary_classical_text",
        "arabic_title": "كتاب التوحيد وإثبات صفات الرب عز وجل",
        "transliteration": "Kitab al-Tawhid wa Ithbat Sifat al-Rabb (Ibn Khuzaymah)",
        "english_title": "Kitab al-Tawhid (by Imam Ibn Khuzaymah)",
        "bengali_title": "কিতাবুত তাওহীদ (ইমাম ইবনু খুযাইমাহ)",
        "author_id": "ibn_khuzaymah",
        "author_arabic": "إمام الأئمة أبو بكر محمد بن إسحاق بن خزيمة النيسابوري",
        "author_death_ah": 311,
        "author_death_ce": 924,
        "verified_editions": [
            "Edited by 'Abd al-'Aziz ibn Ibrahim al-Shahwan (Maktabat al-Rushd, Riyadh, 2 vols.)",
            "Note: Distinguish in lectures from Imam Muhammad ibn 'Abd al-Wahhab's Kitab al-Tawheed (focused on Tawheed al-Uluhiyyah)."
        ],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "lumat_al_itiqad",
        "domain": "Aqidah",
        "work_type": "primary_classical_text",
        "arabic_title": "لمعة الاعتقاد الهادي إلى سبيل الرشاد",
        "transliteration": "Lum'at al-I'tiqad al-Hadi ila Sabil al-Rashad",
        "english_title": "Sufficiency in Creed (Lum'at al-I'tiqad)",
        "bengali_title": "লুমআতুল ই'তিকাদ",
        "author_id": "ibn_qudamah",
        "author_arabic": "الإمام موفق الدين عبد الله بن أحمد بن قدامة المقدسي",
        "author_death_ah": 620,
        "author_death_ce": 1223,
        "verified_editions": [
            "Edited by Badr al-Badr (al-Dar al-Salafiyyah) and widely taught with Sharh Shaykh Ibn 'Uthaymeen and Shaykh Salih al-Fawzan"
        ],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic matn is public domain."
    },
    {
        "id": "al_hamawiyyah",
        "domain": "Aqidah",
        "work_type": "primary_classical_text",
        "arabic_title": "الفتوى الحموية الكبرى",
        "transliteration": "Al-Fatwa al-Hamawiyyah al-Kubra",
        "english_title": "The Great Hamawiyyah Fatwa",
        "bengali_title": "আল-ফাতাওয়াল হামাওয়িয়্যাতুল কুবরা",
        "author_id": "ibn_taymiyyah",
        "author_arabic": "شيخ الإسلام أحمد بن عبد الحليم بن تيمية الحراني",
        "author_death_ah": 728,
        "author_death_ce": 1328,
        "verified_editions": [
            "Edited by Dr. Hamad ibn 'Abd al-Muhsin al-Tuwayjiri (Dar al-Sumay'i, Riyadh); also in Majmu' al-Fatawa Vol. 5"
        ],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "at_tadmuriyyah",
        "domain": "Aqidah",
        "work_type": "primary_classical_text",
        "arabic_title": "الرسالة التدمرية",
        "transliteration": "Al-Risalah al-Tadmuriyyah",
        "english_title": "The Tadmuriyyah Treatise (Attributes and Decree)",
        "bengali_title": "আর-রিসালাতুত তাদমুরিয়্যাহ",
        "author_id": "ibn_taymiyyah",
        "author_arabic": "شيخ الإسلام أحمد بن عبد الحليم بن تيمية الحراني",
        "author_death_ah": 728,
        "author_death_ce": 1328,
        "verified_editions": [
            "Edited by Dr. Muhammad ibn 'Awdah al-Sa'awi (Maktabat al-'Ubaykan, Riyadh); also in Majmu' al-Fatawa Vol. 3"
        ],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "al_qawaid_al_arba",
        "domain": "Aqidah",
        "work_type": "primary_classical_text",
        "arabic_title": "القواعد الأربع",
        "transliteration": "Al-Qawa'id al-Arba'",
        "english_title": "The Four Fundamental Rules",
        "bengali_title": "আল-কাওয়ায়েদুল আরবা' (চারটি মূলনীতি)",
        "author_id": "muhammad_ibn_abd_al_wahhab",
        "author_arabic": "الإمام محمد بن عبد الوهاب التميمي",
        "author_death_ah": 1206,
        "author_death_ce": 1792,
        "verified_editions": ["Ministry of Islamic Affairs (Saudi Arabia) standard matn; taught regularly in Masjid an-Nabawi"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)", "IslamHouse (islamhouse.com)"],
        "copyright_status": "Classical Arabic matn is public domain."
    },
    {
        "id": "nawaqid_al_islam",
        "domain": "Aqidah",
        "work_type": "primary_classical_text",
        "arabic_title": "نواقض الإسلام",
        "transliteration": "Nawaqid al-Islam",
        "english_title": "The Nullifiers of Islam",
        "bengali_title": "নাওয়াকিদুল ইসলাম (ইসলাম ভঙ্গের কারণসমূহ)",
        "author_id": "muhammad_ibn_abd_al_wahhab",
        "author_arabic": "الإمام محمد بن عبد الوهاب التميمي",
        "author_death_ah": 1206,
        "author_death_ce": 1792,
        "verified_editions": ["Included in Mu'allafat al-Shaykh al-Imam Muhammad ibn 'Abd al-Wahhab (Imam Muhammad ibn Saud University, Riyadh)"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic matn is public domain."
    },
    {
        "id": "fath_al_majid",
        "domain": "Aqidah",
        "work_type": "classical_commentary",
        "arabic_title": "فتح المجيد لشرح كتاب التوحيد",
        "transliteration": "Fath al-Majid li-Sharh Kitab al-Tawheed",
        "english_title": "Fath al-Majid (Commentary on Kitab al-Tawheed)",
        "bengali_title": "ফাতহুল মাজীদ (কিতাবুত তাওহীদের ব্যাখ্যাগ্রন্থ)",
        "author_id": "abd_al_rahman_ibn_hasan",
        "author_arabic": "العلامة عبد الرحمن بن حسن آل الشيخ",
        "author_death_ah": 1285,
        "author_death_ce": 1869,
        "verified_editions": [
            "Edited by Muhammad Hamid al-Fiqi with notes by Shaykh 'Abd al-'Aziz ibn Baz (al-Matba'ah al-Salafiyyah / Dar al-Sumay'i)",
            "Edited by Dr. al-Walid ibn 'Abd al-Rahman al-Faryaan (Dar al-Sumay'i, 2 vols.)"
        ],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic commentary is public domain; modern editorial notes remain under publisher copyright."
    },
    {
        "id": "ad_durar_as_saniyyah",
        "domain": "Aqidah",
        "work_type": "epistle_and_fatwa_compilation",
        "arabic_title": "الدرر السنية في الأجوبة النجدية",
        "transliteration": "Al-Durar al-Saniyyah fi al-Ajwibah al-Najdiyyah",
        "english_title": "Al-Durar al-Saniyyah (Compilation of Najdi Scholarly Epistles and Fatwas)",
        "bengali_title": "আদ-দুরারুস সানিয়্যাহ ফিল আজউইবাতিন নাজদিয়্যাহ",
        "author_id": "ibn_qasim_al_najdi",
        "author_arabic": "جمع وترتيب الشيخ عبد الرحمن بن محمد بن قاسم العاصمي النجدي",
        "author_death_ah": 1392,
        "author_death_ce": 1972,
        "verified_editions": [
            "16 volumes (standard Riyadh print, 6th edition 1417 AH / 1996 CE): Vol. 1-4 Aqidah/Tawheed, Vol. 5-8 Fiqh, Vol. 9-16 Jihad/Radd/Tarikh/Indexes.",
            "Provenance note: Multi-author compilation of writings by Muhammad ibn 'Abd al-Wahhab, his sons, grandsons, and Najdi scholars; always verify individual author attribution per epistle."
        ],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws — cataloged reference)"],
        "copyright_status": "Compilation edited in 20th century; only bibliographic metadata is indexed here."
    },
    {
        "id": "usul_al_sunnah_ahmad",
        "domain": "Aqidah",
        "work_type": "primary_classical_text",
        "arabic_title": "أصول السنة للإمام أحمد بن حنبل",
        "transliteration": "Usul al-Sunnah (Imam Ahmad ibn Hanbal)",
        "english_title": "Foundations of the Sunnah (by Imam Ahmad ibn Hanbal)",
        "bengali_title": "উসূলুস সুন্নাহ (ইমাম আহমাদ ইবনু হাম্বল)",
        "author_id": "imam_ahmad",
        "author_arabic": "الإمام أحمد بن حنبل الشيباني",
        "author_death_ah": 241,
        "author_death_ce": 855,
        "verified_editions": [
            "Narrated via 'Abdus ibn Malik al-'Attar, preserved in al-Lalaka'i's Sharh Usul I'tiqad (Vol. 1) and Tabaqat al-Hanabilah; edited by Dr. al-Walid al-Faryaan"
        ],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "madarij_al_salikin",
        "domain": "Aqidah",
        "work_type": "classical_commentary",
        "arabic_title": "مدارج السالكين بين منازل إياك نعبد وإياك نستعين",
        "transliteration": "Madarij al-Salikin",
        "english_title": "Ranks of the Divine Seekers (Madarij al-Salikin)",
        "bengali_title": "মাদারিজুস সালিকীন",
        "author_id": "ibn_al_qayyim",
        "author_arabic": "الإمام شمس الدين محمد بن أبي بكر ابن قيم الجوزية",
        "author_death_ah": 751,
        "author_death_ce": 1350,
        "verified_editions": ["Edited by Muhammad al-Mu'tasim Billah al-Baghdadi (Dar al-Kitab al-'Arabi, 3 vols.) / Dar 'Alam al-Fawa'id"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    # --- B. Hadith Primary Collections, Commentaries & Mustalah ---
    {
        "id": "sunan_abi_dawud",
        "domain": "Hadith",
        "work_type": "primary_hadith_collection",
        "arabic_title": "سنن أبي داود",
        "transliteration": "Sunan Abi Dawud",
        "english_title": "Sunan Abi Dawud",
        "bengali_title": "সুনান আবূ দাঊদ",
        "author_id": "abu_dawud",
        "author_arabic": "الإمام أبو داود سليمان بن الأشعث السجستاني",
        "author_death_ah": 275,
        "author_death_ce": 889,
        "verified_editions": ["Edited by Shu'ayb al-Arna'ut & Muhammad Kamil Qurrah Balali (Dar al-Risalah al-'Alamiyyah, 7 vols., 5274 hadiths)"],
        "lawful_digital_sources": ["Sunnah.com (sunnah.com/abudawud)", "Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "jami_al_tirmidhi",
        "domain": "Hadith",
        "work_type": "primary_hadith_collection",
        "arabic_title": "جامع الترمذي (السنن)",
        "transliteration": "Jami' al-Tirmidhi",
        "english_title": "Jami' al-Tirmidhi",
        "bengali_title": "জামে আত-তিরমিযী",
        "author_id": "al_tirmidhi",
        "author_arabic": "الإمام أبو عيسى محمد بن عيسى الترمذي",
        "author_death_ah": 279,
        "author_death_ce": 892,
        "verified_editions": ["Edited by Ahmad Shakir et al. (Mustafa al-Babi al-Halabi, 5 vols.) / Dr. Bashshar 'Awwad Ma'ruf (Dar al-Gharb al-Islami, 6 vols.)"],
        "lawful_digital_sources": ["Sunnah.com (sunnah.com/tirmidhi)", "Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "sunan_al_nasai",
        "domain": "Hadith",
        "work_type": "primary_hadith_collection",
        "arabic_title": "المجتبى من السنن (سنن النسائي الصغرى)",
        "transliteration": "Sunan al-Nasa'i (Al-Mujtaba)",
        "english_title": "Sunan al-Nasa'i",
        "bengali_title": "সুনান আন-নাসাঈ",
        "author_id": "al_nasai",
        "author_arabic": "الإمام أبو عبد الرحمن أحمد بن شعيب النسائي",
        "author_death_ah": 303,
        "author_death_ce": 915,
        "verified_editions": ["Edited by 'Abd al-Fattah Abu Ghuddah (Maktab al-Matbu'at al-Islamiyyah, Aleppo, 8 vols., 5758 hadiths)"],
        "lawful_digital_sources": ["Sunnah.com (sunnah.com/nasai)", "Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "sunan_ibn_majah",
        "domain": "Hadith",
        "work_type": "primary_hadith_collection",
        "arabic_title": "سنن ابن ماجه",
        "transliteration": "Sunan Ibn Majah",
        "english_title": "Sunan Ibn Majah",
        "bengali_title": "সুনান ইবনু মাজাহ",
        "author_id": "ibn_majah",
        "author_arabic": "الإمام أبو عبد الله محمد بن يزيد بن ماجه القزويني",
        "author_death_ah": 273,
        "author_death_ce": 887,
        "verified_editions": ["Edited by Muhammad Fu'ad 'Abd al-Baqi (2 vols., 4341 hadiths) / Shu'ayb al-Arna'ut (Dar al-Risalah al-'Alamiyyah, 5 vols.)"],
        "lawful_digital_sources": ["Sunnah.com (sunnah.com/ibnmajah)", "Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "muwatta_malik",
        "domain": "Hadith",
        "work_type": "primary_hadith_collection",
        "arabic_title": "موطأ الإمام مالك",
        "transliteration": "Al-Muwatta' (Imam Malik ibn Anas)",
        "english_title": "Muwatta' Imam Malik",
        "bengali_title": "মুয়াত্তা ইমাম মালিক",
        "author_id": "imam_malik",
        "author_arabic": "الإمام مالك بن أنس الأصبحي المدني",
        "author_death_ah": 179,
        "author_death_ce": 795,
        "verified_editions": [
            "Recension of Yahya ibn Yahya al-Laythi edited by Muhammad Fu'ad 'Abd al-Baqi / Muhammad Mustafa al-A'zami (Zayed Foundation, 8 vols.)",
            "Note: Multiple historical recensions exist (Yahya al-Laythi, Abu Mus'ab al-Zuhri, Muhammad al-Shaybani); preserve recension noted by speaker."
        ],
        "lawful_digital_sources": ["Sunnah.com (sunnah.com/malik)", "Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "musnad_ahmad",
        "domain": "Hadith",
        "work_type": "primary_hadith_collection",
        "arabic_title": "مسند الإمام أحمد بن حنبل",
        "transliteration": "Musnad al-Imam Ahmad ibn Hanbal",
        "english_title": "Musnad Imam Ahmad",
        "bengali_title": "মুসনাদ ইমাম আহমাদ",
        "author_id": "imam_ahmad",
        "author_arabic": "الإمام أحمد بن حنبل الشيباني (وبزيادات ابنه عبد الله)",
        "author_death_ah": 241,
        "author_death_ce": 855,
        "verified_editions": ["Edited by Shu'ayb al-Arna'ut et al. (Mu'assasat al-Risalah, Beirut, 50 vols., ~27,647 narrations including Zawa'id 'Abdullah)"],
        "lawful_digital_sources": ["Sunnah.com (sunnah.com/ahmad)", "Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "sharh_sahih_muslim_nawawi",
        "domain": "Hadith",
        "work_type": "hadith_commentary",
        "arabic_title": "المنهاج شرح صحيح مسلم بن الحجاج",
        "transliteration": "Al-Minhaj Sharh Sahih Muslim (Imam al-Nawawi)",
        "english_title": "Sharh Sahih Muslim (by Imam al-Nawawi)",
        "bengali_title": "শারহু সহীহ মুসলিম (ইমাম নববী)",
        "author_id": "al_nawawi",
        "author_arabic": "الإمام محيي الدين يحيى بن شرف النووي الشافعي",
        "author_death_ah": 676,
        "author_death_ce": 1277,
        "verified_editions": [
            "Dar Ihya' al-Turath al-'Arabi (Beirut, 18 vols. in 9)",
            "Scholarly attribution note: Classical Shafi'i jurist and Hadith commentator (not Athari/Salafi in Sifat theology; widely referenced for Hadith fiqh & linguistics while Salafi lecturers note differences on Attributes)."
        ],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "awn_al_mabud",
        "domain": "Hadith",
        "work_type": "hadith_commentary",
        "arabic_title": "عون المعبود شرح سنن أبي داود",
        "transliteration": "'Awn al-Ma'bud Sharh Sunan Abi Dawud",
        "english_title": "'Awn al-Ma'bud (Commentary on Sunan Abi Dawud)",
        "bengali_title": "আওনুল মা'বূদ (সুনান আবূ দাঊদের ব্যাখ্যা)",
        "author_id": "al_azimabadi",
        "author_arabic": "العلامة أبو الطيب محمد شمس الحق العظيم آبادي",
        "author_death_ah": 1329,
        "author_death_ce": 1911,
        "verified_editions": ["Dar al-Kutub al-'Ilmiyyah / al-Maktabah al-Salafiyyah (Madinah, 14 vols., often printed with Ibn al-Qayyim's Tahdhib)"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical/early-modern Arabic commentary is public domain."
    },
    {
        "id": "tuhfat_al_ahwadhi",
        "domain": "Hadith",
        "work_type": "hadith_commentary",
        "arabic_title": "تحفة الأحوذي بشرح جامع الترمذي",
        "transliteration": "Tuhfat al-Ahwadhi bi-Sharh Jami' al-Tirmidhi",
        "english_title": "Tuhfat al-Ahwadhi (Commentary on Jami' al-Tirmidhi)",
        "bengali_title": "তুহফাতুল আহওয়াযী (জামে তিরমিযীর ব্যাখ্যা)",
        "author_id": "al_mubarakfuri",
        "author_arabic": "العلامة أبو العلا محمد عبد الرحمن المباركفوري",
        "author_death_ah": 1353,
        "author_death_ce": 1935,
        "verified_editions": ["Dar al-Kutub al-'Ilmiyyah / al-Maktabah al-Salafiyyah (Madinah, 10 vols.)"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Early-modern Arabic commentary metadata only."
    },
    {
        "id": "umdat_al_qari",
        "domain": "Hadith",
        "work_type": "hadith_commentary",
        "arabic_title": "عمدة القاري شرح صحيح البخاري",
        "transliteration": "'Umdat al-Qari Sharh Sahih al-Bukhari",
        "english_title": "'Umdat al-Qari (Commentary on Sahih al-Bukhari by al-'Ayni)",
        "bengali_title": "উমদাতুল কারী (সহীহ বুখারীর ব্যাখ্যা)",
        "author_id": "al_ayni",
        "author_arabic": "الإمام بدر الدين محمود بن أحمد العيني الحنفي",
        "author_death_ah": 855,
        "author_death_ce": 1451,
        "verified_editions": [
            "Dar Ihya' al-Turath al-'Arabi (Beirut, 25 vols.)",
            "Scholarly attribution note: Major classical Hanafi Hadith commentary (not Salafi/Athari; frequently cited comparatively alongside Fath al-Bari)."
        ],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "taysir_mustalah_al_hadith",
        "domain": "Mustalah al-Hadith",
        "work_type": "contemporary_manual",
        "arabic_title": "تيسير مصطلح الحديث",
        "transliteration": "Taysir Mustalah al-Hadith",
        "english_title": "Taysir Mustalah al-Hadith (Facilitating Hadith Terminology)",
        "bengali_title": "তাইসীরু মুসতালাহিল হাদীস",
        "author_id": "mahmud_al_tahhan",
        "author_arabic": "الدكتور محمود الطحان",
        "author_death_ah": 1444,
        "author_death_ce": 2022,
        "verified_editions": ["Maktabat al-Ma'arif (Riyadh, 10th ed. 1425 AH / 2004 CE); standard university primer"],
        "lawful_digital_sources": ["Bibliographic reference only (contemporary copyrighted textbook)"],
        "copyright_status": "Contemporary copyrighted work — bibliographic metadata only."
    },
    # --- C. Tafsir & Qur'anic Sciences ---
    {
        "id": "tafsir_al_tabari",
        "domain": "Tafsir",
        "work_type": "primary_classical_tafsir",
        "arabic_title": "جامع البيان عن تأويل آي القرآن (تفسير الطبري)",
        "transliteration": "Jami' al-Bayan (Tafsir al-Tabari)",
        "english_title": "Tafsir al-Tabari",
        "bengali_title": "তাফসীর আত-তাবারী",
        "author_id": "al_tabari",
        "author_arabic": "إمام المفسرين أبو جعفر محمد بن جرير الطبري",
        "author_death_ah": 310,
        "author_death_ce": 923,
        "verified_editions": [
            "Edited by Dr. 'Abdullah ibn 'Abd al-Muhsin al-Turki (Dar Hajar, 26 vols.)",
            "Edited by Mahmud & Ahmad Shakir (incomplete through Surah Ibrahim, 16 vols.)"
        ],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)", "King Saud University Ayat project"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "adwa_al_bayan",
        "domain": "Tafsir",
        "work_type": "modern_classical_tafsir",
        "arabic_title": "أضواء البيان في إيضاح القرآن بالقرآن",
        "transliteration": "Adwa' al-Bayan fi Idah al-Qur'an bil-Qur'an",
        "english_title": "Adwa' al-Bayan (by Shaykh al-Shinqiti)",
        "bengali_title": "আদওয়াউল বায়ান (শাইখ শানকীতী)",
        "author_id": "al_shinqiti",
        "author_arabic": "العلامة محمد الأمين بن محمد المختار الشنقيطي",
        "author_death_ah": 1393,
        "author_death_ce": 1973,
        "verified_editions": [
            "Dar 'Alam al-Fawa'id (Makkah, 9 vols., completed after Surah al-Mujadalah by his student Shaykh 'Atiyyah Muhammad Salim)"
        ],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws — reference metadata)"],
        "copyright_status": "20th-century Arabic work — metadata only."
    },
    {
        "id": "muqaddimah_usul_al_tafsir",
        "domain": "Tafsir",
        "work_type": "primary_classical_text",
        "arabic_title": "مقدمة في أصول التفسير",
        "transliteration": "Muqaddimah fi Usul al-Tafsir (Ibn Taymiyyah)",
        "english_title": "Introduction to the Principles of Tafsir",
        "bengali_title": "মুকাদ্দিমাহ ফী উসূলিত তাফসীর",
        "author_id": "ibn_taymiyyah",
        "author_arabic": "شيخ الإسلام أحمد بن عبد الحليم بن تيمية الحراني",
        "author_death_ah": 728,
        "author_death_ce": 1328,
        "verified_editions": ["Edited by Dr. 'Adnan Zarzur (Beirut) / included in Majmu' al-Fatawa Vol. 13; widely taught with Sharh Shaykh Ibn 'Uthaymeen"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    # --- D. Fiqh & Usul al-Fiqh ---
    {
        "id": "al_mughni",
        "domain": "Fiqh",
        "work_type": "primary_classical_fiqh",
        "arabic_title": "المغني لابن قدامة",
        "transliteration": "Al-Mughni (Ibn Qudamah)",
        "english_title": "Al-Mughni (Comparative Fiqh Encyclopedia by Ibn Qudamah)",
        "bengali_title": "আল-মুগনী (ইবনু কুদামাহ)",
        "author_id": "ibn_qudamah",
        "author_arabic": "الإمام موفق الدين عبد الله بن أحمد بن قدامة المقدسي",
        "author_death_ah": 620,
        "author_death_ce": 1223,
        "verified_editions": ["Edited by Dr. 'Abdullah al-Turki & Dr. 'Abd al-Fattah al-Hilu (Dar 'Alam al-Kutub, Riyadh, 15 vols.)"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "umdat_al_fiqh",
        "domain": "Fiqh",
        "work_type": "primary_classical_fiqh",
        "arabic_title": "عمدة الفقه لابن قدامة",
        "transliteration": "'Umdat al-Fiqh (Ibn Qudamah)",
        "english_title": "'Umdat al-Fiqh (Concise Hanbali Fiqh Primer)",
        "bengali_title": "উমদাতুল ফিকহ",
        "author_id": "ibn_qudamah",
        "author_arabic": "الإمام موفق الدين عبد الله بن أحمد بن قدامة المقدسي",
        "author_death_ah": 620,
        "author_death_ce": 1223,
        "verified_editions": ["Edited by Ahmad Muhammad 'Azzuz / widely taught in Al-Masjid an-Nabawi"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic matn is public domain."
    },
    {
        "id": "ar_rawd_al_murbi",
        "domain": "Fiqh",
        "work_type": "classical_commentary",
        "arabic_title": "الروض المربع بشرح زاد المستقنع",
        "transliteration": "Al-Rawd al-Murbi' bi-Sharh Zad al-Mustaqni'",
        "english_title": "Al-Rawd al-Murbi' (Commentary on Zad al-Mustaqni')",
        "bengali_title": "আর-রওদুল মুরবি'",
        "author_id": "al_buhuti",
        "author_arabic": "العلامة منصور بن يونس البهوتي الحنبلي",
        "author_death_ah": 1051,
        "author_death_ce": 1641,
        "verified_editions": ["Edited by Dr. 'Abdullah al-Tayyar / standard Riyadh print with Hashiyat Ibn Qasim (7 vols.)"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "ash_sharh_al_mumti",
        "domain": "Fiqh",
        "work_type": "contemporary_commentary",
        "arabic_title": "الشرح الممتع على زاد المستقنع",
        "transliteration": "Al-Sharh al-Mumti' 'ala Zad al-Mustaqni'",
        "english_title": "Al-Sharh al-Mumti' (by Shaykh Ibn 'Uthaymeen)",
        "bengali_title": "আশ-শারহুল মুমতি' (শাইখ ইবনু উসাইমীন)",
        "author_id": "ibn_uthaymeen",
        "author_arabic": "الشيخ محمد بن صالح العثيمين",
        "author_death_ah": 1421,
        "author_death_ce": 2001,
        "verified_editions": ["Dar Ibn al-Jawzi (Dammam, 15 vols., authorized by Shaykh Ibn 'Uthaymeen Charitable Foundation)"],
        "lawful_digital_sources": ["Official Shaykh Ibn 'Uthaymeen Foundation (binothaimeen.net) — metadata only"],
        "copyright_status": "Contemporary published commentary — bibliographic metadata only."
    },
    {
        "id": "al_mulakhkhas_al_fiqhi",
        "domain": "Fiqh",
        "work_type": "contemporary_manual",
        "arabic_title": "الملخص الفقهي",
        "transliteration": "Al-Mulakhkhas al-Fiqhi",
        "english_title": "A Summary of Islamic Jurisprudence (Al-Mulakhkhas al-Fiqhi)",
        "bengali_title": "আল-মুলাখখাসুল ফিকহী",
        "author_id": "salih_al_fawzan",
        "author_arabic": "الشيخ صالح بن فوزان الفوزان",
        "author_death_ah": None,
        "author_death_ce": None,
        "verified_editions": ["Dar al-'Asimah / General Presidency of Scholarly Research and Ifta (Riyadh, 2 vols.)"],
        "lawful_digital_sources": ["Official alfawzan.af.org.sa — metadata only"],
        "copyright_status": "Contemporary work — metadata only."
    },
    {
        "id": "rawdat_al_nazir",
        "domain": "Usul al-Fiqh",
        "work_type": "primary_classical_text",
        "arabic_title": "روضة الناظر وجنة المناظر في أصول الفقه",
        "transliteration": "Rawdat al-Nazir wa Junnat al-Munazir",
        "english_title": "Rawdat al-Nazir (Usul al-Fiqh by Ibn Qudamah)",
        "bengali_title": "রওদাতুন নাযির ওয়া জান্নাতুল মুনাযির",
        "author_id": "ibn_qudamah",
        "author_arabic": "الإمام موفق الدين عبد الله بن أحمد بن قدامة المقدسي",
        "author_death_ah": 620,
        "author_death_ce": 1223,
        "verified_editions": ["Edited by Dr. 'Abd al-Karim al-Namlah (Maktabat al-Rushd, Riyadh, 3 vols.) / Mu'assasat al-Rayyan"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    # --- E. Classical Arabic Grammar & Lexicography ---
    {
        "id": "al_ajurrumiyyah",
        "domain": "Arabic Grammar",
        "work_type": "primary_classical_grammar",
        "arabic_title": "المقدمة الآجرومية في مبادئ علم العربية",
        "transliteration": "Al-Muqaddimah al-Ajurrumiyyah",
        "english_title": "Al-Ajurrumiyyah (Foundational Arabic Grammar)",
        "bengali_title": "আল-আজরূমিয়্যাহ (আরবি ব্যাকরণ)",
        "author_id": "ibn_ajurrum",
        "author_arabic": "أبو عبد الله محمد بن محمد بن داود الصنهاجي (ابن آجروم)",
        "author_death_ah": 723,
        "author_death_ce": 1323,
        "verified_editions": ["Widely taught with Al-Tuhfah al-Saniyyah (Muhammad Muhyi al-Din 'Abd al-Hamid) & Sharh Shaykh Ibn 'Uthaymeen"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic matn is public domain."
    },
    {
        "id": "alfiyyat_ibn_malik",
        "domain": "Arabic Grammar",
        "work_type": "primary_classical_grammar",
        "arabic_title": "ألفية ابن مالك (الخلاصة في النحو والتصريف)",
        "transliteration": "Alfiyyat Ibn Malik",
        "english_title": "Alfiyyat Ibn Malik (Thousand-Line Arabic Grammar Poem)",
        "bengali_title": "আলফিয়্যাতু ইবনু মালিক",
        "author_id": "ibn_malik",
        "author_arabic": "الإمام جمال الدين محمد بن عبد الله بن مالك الطائي الجياني",
        "author_death_ah": 672,
        "author_death_ce": 1274,
        "verified_editions": ["Standard 1002-line verse text with Sharh Ibn 'Aqil and Sharh al-Ashmuni"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic poem is public domain."
    },
    {
        "id": "qatr_an_nada",
        "domain": "Arabic Grammar",
        "work_type": "primary_classical_grammar",
        "arabic_title": "قطر الندى وبل الصدى",
        "transliteration": "Qatr al-Nada wa Ball al-Sada",
        "english_title": "Qatr al-Nada (Intermediate Arabic Syntax by Ibn Hisham)",
        "bengali_title": "কাতরুন নাদা ওয়া বাল্লুস সাদা",
        "author_id": "ibn_hisham_al_ansari",
        "author_arabic": "الإمام جمال الدين عبد الله بن يوسف بن هشام الأنصاري",
        "author_death_ah": 761,
        "author_death_ce": 1360,
        "verified_editions": ["Edited by Muhammad Muhyi al-Din 'Abd al-Hamid (Cairo)"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "mughni_al_labib",
        "domain": "Arabic Grammar",
        "work_type": "primary_classical_grammar",
        "arabic_title": "مغني اللبيب عن كتب الأعاريب",
        "transliteration": "Mughni al-Labib 'an Kutub al-A'arib",
        "english_title": "Mughni al-Labib (Particles, Ellipsis & Syntax by Ibn Hisham)",
        "bengali_title": "মুগনিল লাবীব",
        "author_id": "ibn_hisham_al_ansari",
        "author_arabic": "الإمام جمال الدين عبد الله بن يوسف بن هشام الأنصاري",
        "author_death_ah": 761,
        "author_death_ce": 1360,
        "verified_editions": ["Edited by Dr. Mazin al-Mubarak & Muhammad 'Ali Hamd Allah (Dar al-Fikr, Damascus)"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic text is public domain."
    },
    {
        "id": "shadha_al_arf",
        "domain": "Arabic Grammar",
        "work_type": "classical_morphology",
        "arabic_title": "شذا العرف في فن الصرف",
        "transliteration": "Shadha al-'Arf fi Fann al-Sarf",
        "english_title": "Shadha al-'Arf (Arabic Morphology)",
        "bengali_title": "শাযাল আরফ ফী ফান্নিস সারফ",
        "author_id": "ahmad_al_hamalawi",
        "author_arabic": "الشيخ أحمد بن محمد الحملاوي",
        "author_death_ah": 1351,
        "author_death_ce": 1932,
        "verified_editions": ["Standard Cairo / Dar al-Kiyan / Dar Ibn al-Jawzi Arabic morphology textbook"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Early-20th-century Arabic text — metadata only."
    },
    {
        "id": "maqayis_al_lughah",
        "domain": "Arabic Lexicography",
        "work_type": "classical_lexicon",
        "arabic_title": "معجم مقاييس اللغة",
        "transliteration": "Mu'jam Maqayis al-Lughah",
        "english_title": "Maqayis al-Lughah (Root Semantics Lexicon by Ibn Faris)",
        "bengali_title": "মু'জামু মাকায়ীসিল লুগাহ",
        "author_id": "ibn_faris",
        "author_arabic": "أبو الحسين أحمد بن فارس بن زكريا القزويني",
        "author_death_ah": 395,
        "author_death_ce": 1004,
        "verified_editions": ["Edited by 'Abd al-Salam Muhammad Harun (Dar al-Fikr, 6 vols.)"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic lexicon is public domain."
    },
    {
        "id": "lisan_al_arab",
        "domain": "Arabic Lexicography",
        "work_type": "classical_lexicon",
        "arabic_title": "لسان العرب",
        "transliteration": "Lisan al-'Arab",
        "english_title": "Lisan al-'Arab (Encyclopedic Classical Arabic Dictionary)",
        "bengali_title": "লিসানুল আরব",
        "author_id": "ibn_manzur",
        "author_arabic": "جمال الدين محمد بن مكرم بن منظور الأفريقي",
        "author_death_ah": 711,
        "author_death_ce": 1311,
        "verified_editions": ["Dar Sadir (Beirut, 15 vols.) based on the Bulaq edition"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic lexicon is public domain."
    },
    {
        "id": "taj_al_arus",
        "domain": "Arabic Lexicography",
        "work_type": "classical_lexicon",
        "arabic_title": "تاج العروس من جواهر القاموس",
        "transliteration": "Taj al-'Arus min Jawahir al-Qamus",
        "english_title": "Taj al-'Arus (Classical Arabic Lexicon by al-Zabidi)",
        "bengali_title": "তাজুল আরূস",
        "author_id": "al_zabidi",
        "author_arabic": "محمد مرتضى الحسيني الزبيدي",
        "author_death_ah": 1205,
        "author_death_ce": 1791,
        "verified_editions": ["Ministry of Guidance & Information (Kuwait National Council for Culture, 40 vols.)"],
        "lawful_digital_sources": ["Al-Maktaba al-Shamela (shamela.ws)"],
        "copyright_status": "Classical Arabic lexicon is public domain."
    },
]

NEW_SCHOLARS = [
    {"id": "abdullah_ibn_ahmad", "arabic_names": ["عبد الله بن أحمد", "عبد الله بن الإمام أحمد"], "english": "'Abdullah ibn Ahmad ibn Hanbal", "bengali": "আবদুল্লাহ ইবনু আহমাদ ইবনু হাম্বল", "death_ah": 290, "death_ce": 903, "era": "Classical (Salaf)", "known_for": "Kitab al-Sunnah, Zawa'id al-Musnad"},
    {"id": "al_khallal", "arabic_names": ["الخلال", "أبو بكر الخلال"], "english": "Abu Bakr al-Khallal", "bengali": "আবূ বকর আল-খাল্লাল", "death_ah": 311, "death_ce": 923, "era": "Classical (Salaf)", "known_for": "Kitab al-Sunnah, collector of Imam Ahmad's Masa'il"},
    {"id": "ibn_khuzaymah", "arabic_names": ["ابن خزيمة", "الإمام ابن خزيمة"], "english": "Imam Ibn Khuzaymah", "bengali": "ইমাম ইবনু খুযাইমাহ", "death_ah": 311, "death_ce": 924, "era": "Classical (Hadith/Aqidah)", "known_for": "Sahih Ibn Khuzaymah, Kitab al-Tawhid"},
    {"id": "ibn_battah", "arabic_names": ["ابن بطة", "ابن بطة العكبري"], "english": "Imam Ibn Battah al-'Ukbari", "bengali": "ইমাম ইবনু বাত্তাহ", "death_ah": 387, "death_ce": 997, "era": "Classical (Aqidah)", "known_for": "Al-Ibanah al-Kubra, Al-Ibanah al-Sughra"},
    {"id": "ibn_majah", "arabic_names": ["ابن ماجه", "الإمام ابن ماجه"], "english": "Imam Ibn Majah", "bengali": "ইমাম ইবনু মাজাহ", "death_ah": 273, "death_ce": 887, "era": "Classical (Hadith)", "known_for": "Sunan Ibn Majah"},
    {"id": "ibn_qudamah", "arabic_names": ["ابن قدامة", "الموفق ابن قدامة", "ابن قدامة المقدسي"], "english": "Imam Ibn Qudamah al-Maqdisi", "bengali": "ইমাম ইবনু কুদামাহ আল-মাকদিসী", "death_ah": 620, "death_ce": 1223, "era": "Classical (Fiqh/Aqidah)", "known_for": "Al-Mughni, Lum'at al-I'tiqad, Rawdat al-Nazir, 'Umdat al-Fiqh"},
    {"id": "abd_al_rahman_ibn_hasan", "arabic_names": ["عبد الرحمن بن حسن", "الشيخ عبد الرحمن بن حسن آل الشيخ"], "english": "Shaykh 'Abd al-Rahman ibn Hasan Al al-Shaykh", "bengali": "শাইখ আবদুর রহমান ইবনু হাসান আলে শাইখ", "death_ah": 1285, "death_ce": 1869, "era": "Revivalist (Aqidah)", "known_for": "Fath al-Majid, Qurrat 'Uyun al-Muwahhidin"},
    {"id": "ibn_qasim_al_najdi", "arabic_names": ["ابن قاسم", "عبد الرحمن بن قاسم"], "english": "Shaykh 'Abd al-Rahman ibn Qasim al-Najdi", "bengali": "শাইখ আবদুর রহমান ইবনু কাসিম", "death_ah": 1392, "death_ce": 1972, "era": "Modern Classical (Compilation)", "known_for": "Compiler of Majmu' al-Fatawa (Ibn Taymiyyah) and Al-Durar al-Saniyyah"},
    {"id": "al_shinqiti", "arabic_names": ["الشنقيطي", "الشيخ محمد الأمين الشنقيطي"], "english": "Shaykh Muhammad al-Amin al-Shinqiti", "bengali": "শাইখ মুহাম্মাদ আল-আমীন আশ-শানকীতী", "death_ah": 1393, "death_ce": 1973, "era": "Contemporary (Tafsir/Usul)", "known_for": "Adwa' al-Bayan, Mudhakkirat Usul al-Fiqh"},
    {"id": "al_buhuti", "arabic_names": ["البهوتي", "منصور البهوتي"], "english": "Imam Mansur al-Buhuti", "bengali": "ইমাম মানসূর আল-বুহূতী", "death_ah": 1051, "death_ce": 1641, "era": "Classical (Hanbali Fiqh)", "known_for": "Al-Rawd al-Murbi', Kashshaf al-Qina'"},
    {"id": "al_ayni", "arabic_names": ["العيني", "بدر الدين العيني"], "english": "Imam Badr al-Din al-'Ayni", "bengali": "ইমাম বদরুদ্দীন আল-আইনী", "death_ah": 855, "death_ce": 1451, "era": "Classical (Hanafi Hadith Commentary)", "known_for": "'Umdat al-Qari Sharh Sahih al-Bukhari"},
    {"id": "al_azimabadi", "arabic_names": ["العظيم آبادي", "شمس الحق العظيم آبادي"], "english": "Shaykh Shams al-Haqq al-'Azimabadi", "bengali": "শাইখ শামসুল হক আযীমাবাদী", "death_ah": 1329, "death_ce": 1911, "era": "Modern Classical (Hadith Commentary)", "known_for": "'Awn al-Ma'bud Sharh Sunan Abi Dawud"},
    {"id": "al_mubarakfuri", "arabic_names": ["المباركفوري", "عبد الرحمن المباركفوري"], "english": "Shaykh 'Abd al-Rahman al-Mubarakfuri", "bengali": "শাইখ আবদুর রহমান আল-মুবারকপুরী", "death_ah": 1353, "death_ce": 1935, "era": "Modern Classical (Hadith Commentary)", "known_for": "Tuhfat al-Ahwadhi Sharh Jami' al-Tirmidhi"},
    {"id": "mahmud_al_tahhan", "arabic_names": ["محمود الطحان", "الدكتور محمود الطحان"], "english": "Dr. Mahmud al-Tahhan", "bengali": "ড. মাহমূদ আত-তাহ্‌হান", "death_ah": 1444, "death_ce": 2022, "era": "Contemporary (Mustalah)", "known_for": "Taysir Mustalah al-Hadith"},
    {"id": "ibn_ajurrum", "arabic_names": ["ابن آجروم", "الآجرومي"], "english": "Imam Ibn Ajurrum", "bengali": "ইমাম ইবনু আজরূম", "death_ah": 723, "death_ce": 1323, "era": "Classical (Arabic Grammar)", "known_for": "Al-Muqaddimah al-Ajurrumiyyah"},
    {"id": "ibn_malik", "arabic_names": ["ابن مالك", "الإمام ابن مالك"], "english": "Imam Ibn Malik", "bengali": "ইমাম ইবনু মালিক", "death_ah": 672, "death_ce": 1274, "era": "Classical (Arabic Grammar)", "known_for": "Alfiyyat Ibn Malik"},
    {"id": "ibn_hisham_al_ansari", "arabic_names": ["ابن هشام", "ابن هشام الأنصاري"], "english": "Imam Ibn Hisham al-Ansari", "bengali": "ইমাম ইবনু হিশাম আল-আনসারী", "death_ah": 761, "death_ce": 1360, "era": "Classical (Arabic Grammar)", "known_for": "Qatr al-Nada, Mughni al-Labib"},
    {"id": "ahmad_al_hamalawi", "arabic_names": ["الحملاوي", "أحمد الحملاوي"], "english": "Shaykh Ahmad al-Hamalawi", "bengali": "শাইখ আহমাদ আল-হামলাভী", "death_ah": 1351, "death_ce": 1932, "era": "Modern Classical (Morphology)", "known_for": "Shadha al-'Arf fi Fann al-Sarf"},
    {"id": "ibn_faris", "arabic_names": ["ابن فارس", "أحمد بن فارس"], "english": "Imam Ibn Faris", "bengali": "ইমাম ইবনু ফারিস", "death_ah": 395, "death_ce": 1004, "era": "Classical (Lexicography)", "known_for": "Mu'jam Maqayis al-Lughah"},
    {"id": "ibn_manzur", "arabic_names": ["ابن منظور"], "english": "Ibn Manzur", "bengali": "ইবনু মানযূর", "death_ah": 711, "death_ce": 1311, "era": "Classical (Lexicography)", "known_for": "Lisan al-'Arab"},
    {"id": "al_zabidi", "arabic_names": ["الزبيدي", "مرتضى الزبيدي"], "english": "Murtada al-Zabidi", "bengali": "মুরতাদা আয-যাবীদী", "death_ah": 1205, "death_ce": 1791, "era": "Classical (Lexicography)", "known_for": "Taj al-'Arus"},
    {"id": "abd_al_muhsin_al_abbad", "arabic_names": ["عبد المحسن العباد", "الشيخ عبد المحسن العباد", "العلامة العباد"], "english": "Shaykh 'Abd al-Muhsin al-'Abbad al-Badr", "bengali": "শাইখ আবদুল মুহসিন আল-আব্বাদ আল-বদর", "death_ah": None, "death_ce": None, "era": "Contemporary (Al-Masjid an-Nabawi)", "known_for": "Senior Hadith scholar of Al-Masjid an-Nabawi; decades-long commentaries on the Six Books"},
]

NEW_GLOSSARY = [
    {
        "id": "al_fadl",
        "domain": "Scholarly & Qur'anic Terminology",
        "arabic": "الفضل",
        "transliteration": "al-Fadl",
        "english": "virtue, bounty, grace, or merit (depending on context)",
        "bengali": "ফযীলত, অনুগ্রহ বা মর্যাদা (প্রসঙ্গভেদে)",
        "explanation": "Never leave untranslated in Bangla; denotes Allah's bounty ('من فضله' = from His grace/bounty) or the excellence/merit of a deed ('فضل التوحيد' = the virtue of Tawheed).",
        "source_reference": "Lisan al-'Arab & Maqayis al-Lughah (root f-d-l); Kitab al-Tawheed Ch. 2",
        "confidence": "high",
        "book_ids": ["kitab_al_tawheed", "lisan_al_arab", "maqayis_al_lughah"]
    },
    {
        "id": "al_ibadah",
        "domain": "Aqidah & Tawheed",
        "arabic": "العبادة",
        "transliteration": "al-'Ibadah",
        "english": "worship (comprehensive devotion to Allah in speech and action)",
        "bengali": "ইবাদত (কখনোই 'পূজা' নয়)",
        "explanation": "Ibn Taymiyyah's classical definition in al-'Ubudiyyah: a comprehensive term for everything Allah loves and is pleased with of inward and outward sayings and actions. In Bengali, always render as 'ইবাদত' — NEVER 'পূজা'.",
        "source_reference": "Ibn Taymiyyah, al-'Ubudiyyah; Kitab al-Tawheed",
        "confidence": "high",
        "book_ids": ["kitab_al_tawheed", "al_usool_al_thalatha"]
    },
    {
        "id": "al_aal_wal_ashab",
        "domain": "Scholarly Expressions",
        "arabic": "وعلى آله وأصحابه أجمعين",
        "transliteration": "wa 'ala alihi wa ashabihi ajma'in",
        "english": "and upon his family and all of his companions",
        "bengali": "এবং তাঁর পরিবারবর্গ ও সকল সাহাবীর উপর",
        "explanation": "Standard opening salawat phrase in virtually every Haramain lecture; prevents fragment hallucination when VAD splits opening dua clauses.",
        "source_reference": "Classical Khutbah & lecture opening formula (Sharh Kitab al-Tawheed Lesson 01)",
        "confidence": "high",
        "book_ids": ["kitab_al_tawheed"]
    },
    {
        "id": "hujjatan_lana_la_alayna",
        "domain": "Scholarly Expressions",
        "arabic": "حجة لنا لا علينا",
        "transliteration": "hujjatan lana la 'alayna",
        "english": "a proof in our favor, not against us",
        "bengali": "আমাদের পক্ষে দলীল (প্রমাণ) করুন, আমাদের বিপক্ষে নয়",
        "explanation": "Frequent Prophetic and scholarly supplication meaning may the knowledge/Qur'an testify for us on Judgment Day rather than against us.",
        "source_reference": "Sahih Muslim 223 ('والقرآن حجة لك أو عليك')",
        "confidence": "high",
        "book_ids": ["sahih_muslim"]
    },
    {
        "id": "majlisuna_hadha",
        "domain": "Scholarly Expressions",
        "arabic": "مجلسنا هذا",
        "transliteration": "majlisuna hadha",
        "english": "this gathering (or study session) of ours",
        "bengali": "আমাদের এই মজলিস (বা দারসের আসর)",
        "explanation": "In a lecture context 'مجلس' means a scholarly gathering/session, NOT 'মঞ্জিল' (house/destination).",
        "source_reference": "Lisan al-'Arab; Masjid an-Nabawi lecture openings",
        "confidence": "high",
        "book_ids": ["lisan_al_arab"]
    },
    {
        "id": "abduhu_wa_rasuluhu",
        "domain": "Aqidah & Tawheed",
        "arabic": "عبده ورسوله",
        "transliteration": "'abduhu wa rasuluhu",
        "english": "His servant and His Messenger",
        "bengali": "তাঁর বান্দা ও রাসূল",
        "explanation": "Part of the Shahadah affirming both servitude ('বান্দা', never 'ভক্ত') and messengership ('রাসূল') of Prophet Muhammad (peace be upon him).",
        "source_reference": "Sahih al-Bukhari 3445; Kitab al-Tawheed",
        "confidence": "high",
        "book_ids": ["sahih_al_bukhari", "kitab_al_tawheed"]
    },
    {
        "id": "al_wujub_protected",
        "domain": "Usul al-Fiqh",
        "arabic": "الأصل في الأمر الوجوب",
        "transliteration": "al-aslu fi al-amri al-wujub",
        "english": "the default ruling of a command is obligation (wujub)",
        "bengali": "আদেশের মূল বিধান হলো ওয়াজিব হওয়া",
        "explanation": "Core Usul al-Fiqh maxim. 'الوجوب' ALWAYS means religious obligation (ওয়াজিব) — NEVER 'অপরাধ' (crime).",
        "source_reference": "Rawdat al-Nazir; Al-Usul min 'Ilm al-Usul",
        "confidence": "high",
        "book_ids": ["rawdat_al_nazir", "al_usul_min_ilm_al_usul"]
    },
    {
        "id": "al_idmar_hadhf",
        "domain": "Arabic Grammar",
        "arabic": "الإضمار والحذف",
        "transliteration": "al-idmar wal-hadhf",
        "english": "grammatical ellipsis and implied omission",
        "bengali": "ব্যাকরণগত উহ্য রাখা (ইদমার ও হাযফ)",
        "explanation": "Classical Arabic syntax often omits an understood verb or noun carried over from the preceding clause; translators must recover context from prior Arabic sentences without inventing theology.",
        "source_reference": "Ibn Hisham, Mughni al-Labib (Section on Hadhf & Taqdir)",
        "confidence": "high",
        "book_ids": ["mughni_al_labib", "qatr_an_nada"]
    },
    {
        "id": "al_isnad_sanad",
        "domain": "Mustalah al-Hadith",
        "arabic": "إسناده",
        "transliteration": "isnaduhu",
        "english": "its chain of narration (isnad)",
        "bengali": "এর সনদ (বর্ণনাশৃঙ্খলা)",
        "explanation": "Refers exclusively to the chain of narrators transmitting a hadith ('সনদ'/'ইসনাদ'), NEVER 'ইস্তেমাল' (usage).",
        "source_reference": "Ibn Hajar, Nuzhat al-Nazar; Taysir Mustalah al-Hadith",
        "confidence": "high",
        "book_ids": ["nukhbat_al_fikar", "taysir_mustalah_al_hadith"]
    },
    {
        "id": "nawaqid_term",
        "domain": "Aqidah & Tawheed",
        "arabic": "نواقض الإسلام",
        "transliteration": "Nawaqid al-Islam",
        "english": "nullifiers of Islam",
        "bengali": "ইসলাম ভঙ্গের কারণসমূহ (নাওয়াকিদুল ইসলাম)",
        "explanation": "Acts or beliefs that nullify one's Islam according to scholarly consensus and textual proofs.",
        "source_reference": "Imam Muhammad ibn 'Abd al-Wahhab, Nawaqid al-Islam",
        "confidence": "high",
        "book_ids": ["nawaqid_al_islam"]
    },
    {
        "id": "al_qawaid_al_arba_term",
        "domain": "Aqidah & Tawheed",
        "arabic": "القواعد الأربع",
        "transliteration": "Al-Qawa'id al-Arba'",
        "english": "the Four Fundamental Rules (concerning Tawheed and Shirk)",
        "bengali": "চারটি মূলনীতি (আল-কাওয়ায়েদুল আরবা')",
        "explanation": "Short foundational Aqidah primer frequently taught in Haramain introductory lessons.",
        "source_reference": "Imam Muhammad ibn 'Abd al-Wahhab, Al-Qawa'id al-Arba'",
        "confidence": "high",
        "book_ids": ["al_qawaid_al_arba"]
    },
    {
        "id": "at_tashbih_tamthil",
        "domain": "Aqidah & Tawheed",
        "arabic": "التمثيل والتكييف",
        "transliteration": "al-tamthil wal-takyif",
        "english": "likening Allah to creation (tamthil) and specifying how His Attributes are (takyif)",
        "bengali": "সৃষ্টির সাথে তুলনা (তামসীল) এবং ধরন নির্ধারণ (তাকয়ীফ)",
        "explanation": "Two of the four negated errors in Athari creed regarding Allah's Names and Attributes (never translate 'تكييف' as 'অনুপাত' or 'metaphorical interpretation').",
        "source_reference": "Ibn Taymiyyah, Al-'Aqidah al-Wasitiyyah & Al-Risalah al-Tadmuriyyah",
        "confidence": "high",
        "book_ids": ["al_aqidah_al_wasitiyyah", "at_tadmuriyyah", "al_hamawiyyah"]
    },
]


def merge_by_id(existing_list: list[dict], additions: list[dict]) -> tuple[list[dict], int]:
    seen = {x["id"] for x in existing_list}
    added = 0
    for item in additions:
        if item["id"] not in seen:
            existing_list.append(item)
            seen.add(item["id"])
            added += 1
    return existing_list, added


def main() -> None:
    # 1. Expand books.json
    books_p = KB_DIR / "books.json"
    books_doc = json.loads(books_p.read_text(encoding="utf-8"))
    books_doc["schema_version"] = "2.0.0"
    books_doc["books"], b_add = merge_by_id(books_doc["books"], NEW_BOOKS)
    books_p.write_text(json.dumps(books_doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    # 2. Expand scholars.json
    sch_p = KB_DIR / "scholars.json"
    sch_doc = json.loads(sch_p.read_text(encoding="utf-8"))
    sch_doc["schema_version"] = "2.0.0"
    sch_doc["scholars"], s_add = merge_by_id(sch_doc["scholars"], NEW_SCHOLARS)
    sch_p.write_text(json.dumps(sch_doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    # 3. Expand glossary.json
    gl_p = KB_DIR / "glossary.json"
    gl_doc = json.loads(gl_p.read_text(encoding="utf-8"))
    gl_doc["schema_version"] = "2.0.0"
    gl_doc["entries"], g_add = merge_by_id(gl_doc["entries"], NEW_GLOSSARY)
    gl_p.write_text(json.dumps(gl_doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print(
        f"KB Expanded cleanly: books={len(books_doc['books'])} (+{b_add}), "
        f"scholars={len(sch_doc['scholars'])} (+{s_add}), "
        f"glossary={len(gl_doc['entries'])} (+{g_add}), "
        f"total_docs={len(books_doc['books']) + len(sch_doc['scholars']) + len(gl_doc['entries'])}"
    )


if __name__ == "__main__":
    main()

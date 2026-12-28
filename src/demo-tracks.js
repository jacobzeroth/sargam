(function (global) {
  'use strict';

  const DEMOS = [
    {
      id: 'neon-monsoon',
      lang: 'en',
      langName: 'English',
      nativeName: 'English',
      title: 'Neon Monsoon',
      titleNative: 'Neon Monsoon',
      artist: 'The Midnight Circuit',
      album: 'Afterglow FM',
      year: 2026,
      genre: 'Synth-pop',
      sound: 'synthwave',
      bpm: 102,
      rootPc: 2,
      mode: 'minor',
      keyLabel: 'D Minor',
      mood: 'Euphoric',
      moodLine: 'Neon-lit & nostalgic',
      paletteId: 'midnight-ember',
      motif: 'rain',
      description: 'Two strangers share one cracked umbrella and a pair of earbuds as a neon-lit downpour turns an ordinary street into a dance floor.',
      introBars: 4,
      beatsPerLine: 8,
      outroBars: 2,
      lines: [
        {
          section: 'Verse 1',
          text: 'Last bus humming down Lantern Avenue',
          roman: 'Last bus humming down Lantern Avenue',
          translation: 'Last bus humming down Lantern Avenue'
        },
        {
          text: 'Cracked umbrella, one earbud each',
          roman: 'Cracked umbrella, one earbud each',
          translation: 'Cracked umbrella, one earbud each'
        },
        {
          text: 'You laughed when the first drop hit your shoes',
          roman: 'You laughed when the first drop hit your shoes',
          translation: 'You laughed when the first drop hit your shoes'
        },
        {
          text: "Now the whole city's counting in beats",
          roman: "Now the whole city's counting in beats",
          translation: "Now the whole city's counting in beats"
        },
        {
          section: 'Pre-Chorus',
          text: 'Turn the volume up and pull me through',
          roman: 'Turn the volume up and pull me through',
          translation: 'Turn the volume up and pull me through'
        },
        {
          section: 'Chorus',
          text: 'Neon monsoon, dance with me tonight',
          roman: 'Neon monsoon, dance with me tonight',
          translation: 'Neon monsoon, dance with me tonight'
        },
        {
          text: 'Let the sky spill electric light',
          roman: 'Let the sky spill electric light',
          translation: 'Let the sky spill electric light'
        },
        {
          text: "One shared song and we're holding on tight",
          roman: "One shared song and we're holding on tight",
          translation: "One shared song and we're holding on tight"
        },
        {
          section: 'Bridge',
          text: 'Thunder cracks like a snare drum roll',
          roman: 'Thunder cracks like a snare drum roll',
          translation: 'Thunder cracks like a snare drum roll'
        },
        {
          text: 'Every alley turns to stereo',
          roman: 'Every alley turns to stereo',
          translation: 'Every alley turns to stereo'
        },
        {
          section: 'Chorus',
          text: 'Neon monsoon, dance with me tonight',
          roman: 'Neon monsoon, dance with me tonight',
          translation: 'Neon monsoon, dance with me tonight'
        },
        {
          text: 'Let the whole street shimmer alive',
          roman: 'Let the whole street shimmer alive',
          translation: 'Let the whole street shimmer alive'
        },
        {
          section: 'Outro',
          text: 'Keep my hand, love, till the clouds run dry',
          roman: 'Keep my hand, love, till the clouds run dry',
          translation: 'Keep my hand, love, till the clouds run dry'
        }
      ]
    },
    {
      id: 'nilavu-pesum',
      lang: 'ta',
      langName: 'Tamil',
      nativeName: 'தமிழ்',
      title: 'Nilavu Pesum',
      titleNative: 'நிலவு பேசும்',
      artist: 'Aarohan & Meera',
      album: 'Iravu Mazhai',
      year: 2026,
      genre: 'Tamil Melody',
      sound: 'tamil-ballad',
      bpm: 92,
      rootPc: 7,
      mode: 'mohanam',
      keyLabel: 'G Mohanam',
      mood: 'Romantic',
      moodLine: 'Moonlit & tender',
      paletteId: 'madras-filter',
      motif: 'moon',
      description: 'Across a rain-washed terrace, the moon becomes a gentle messenger for a love that has not yet found its words.',
      introBars: 4,
      beatsPerLine: 8,
      outroBars: 2,
      lines: [
        {
          section: 'Verse 1',
          text: 'மழை கழுவிய உன் மாடியில்',
          roman: 'Mazhai kazhuviya un maadiyil',
          translation: 'On your terrace, washed clean by the rain'
        },
        {
          text: 'மல்லிகை மணம் மெல்ல வரும்',
          roman: 'Malligai manam mella varum',
          translation: 'The scent of jasmine drifts in, soft and slow'
        },
        {
          text: 'வேப்ப மரத்தென்றல் தாலாட்டும்',
          roman: 'Veppa marathendral thaalattum',
          translation: 'The neem-tree breeze sings a lullaby'
        },
        {
          text: 'பழைய பாடல் மனதை அள்ளும்',
          roman: 'Pazhaiya paadal manadhai allum',
          translation: 'An old song sweeps my heart away'
        },
        {
          section: 'Pre-Chorus',
          text: 'சொல்லாத ஏக்கம் என்னுள் பொங்கும்',
          roman: 'Sollaadha ekkam ennul pongum',
          translation: 'An unspoken longing rises in me'
        },
        {
          section: 'Chorus',
          text: 'நிலவு பேசும், கேள் அன்பே',
          roman: 'Nilavu pesum, kel anbe',
          translation: 'The moon speaks: listen, my love'
        },
        {
          text: 'மழைத்துளியில் ஒளி வரையும்',
          roman: 'Mazhaith thuliyil oli varaiyum',
          translation: 'It paints soft light on every raindrop'
        },
        {
          text: 'உன் மௌனத்தில் பாடல் முளைக்கும்',
          roman: 'Un maunathil paadal mulaikkum',
          translation: 'In your silence, a song starts to bloom'
        },
        {
          section: 'Bridge',
          text: 'நாடாவின் ஓசை காற்றில் கரையும்',
          roman: 'Naadaavin osai kaatril karaiyum',
          translation: "The tape's melody fades into the wind"
        },
        {
          text: 'உன் பெயர் மட்டும் நெஞ்சில் நிற்கும்',
          roman: 'Un peyar mattum nenjil nirkum',
          translation: 'Only your name remains in my heart'
        },
        {
          section: 'Chorus',
          text: 'நிலவு பேசும், கேள் அன்பே',
          roman: 'Nilavu pesum, kel anbe',
          translation: 'The moon speaks: listen, my love'
        },
        {
          text: 'வானம் முழுதும் உன் குரலே',
          roman: 'Vaanam muzhudhum un kurale',
          translation: 'The whole sky carries your voice'
        },
        {
          section: 'Outro',
          text: 'மழை முடிந்தும் நீ வருவாயா?',
          roman: 'Mazhai mudindhum nee varuvaaya?',
          translation: 'Even after the rain ends, will you come?'
        }
      ]
    },
    {
      id: 'barish-ke-rang',
      lang: 'hi',
      langName: 'Hindi',
      nativeName: 'हिन्दी',
      title: 'Barish Ke Rang',
      titleNative: 'बारिश के रंग',
      artist: 'Iraa & The Safar Collective',
      album: 'Chhat Par Baarish',
      year: 2026,
      genre: 'Indie Pop',
      sound: 'hindi-pop',
      bpm: 100,
      rootPc: 9,
      mode: 'kirwani',
      keyLabel: 'A Kirwani',
      mood: 'Nostalgic',
      moodLine: 'Rain-soaked & hopeful',
      paletteId: 'monsoon-ink',
      motif: 'monsoon',
      description: 'A rooftop downpour in a small town turns chai steam, old photographs and easy friendship into a quiet riot of colour.',
      introBars: 4,
      beatsPerLine: 8,
      outroBars: 2,
      lines: [
        {
          section: 'Verse 1',
          text: 'बारिश गाती है टिन की छत पर',
          roman: 'Barish gaati hai tin ki chhat par',
          translation: 'The rain sings on the tin roof'
        },
        {
          text: 'भीगी खिड़की, गरम सी चाय',
          roman: 'Bheegi khidki, garam si chai',
          translation: 'Wet windowpanes and a warm cup of chai'
        },
        {
          text: 'पुरानी तस्वीरें धीरे से बोलीं',
          roman: 'Purani tasveerein dheere se bolin',
          translation: 'Old photographs spoke softly to me'
        },
        {
          text: 'दोस्ती फिर से पास ले आई',
          roman: 'Dosti phir se paas le aayi',
          translation: 'Friendship drew us close again'
        },
        {
          section: 'Pre-Chorus',
          text: 'भीगे मन में एक नया रंग जागा',
          roman: 'Bheege man mein ek naya rang jaaga',
          translation: 'In my rain-soft heart, a new colour wakes'
        },
        {
          section: 'Chorus',
          text: 'बारिश के रंग, ओ बारिश के रंग',
          roman: 'Barish ke rang, o barish ke rang',
          translation: 'The colours of rain, oh, the colours of rain'
        },
        {
          text: 'धूसर दिन में रंग लौट आए',
          roman: 'Dhoosar din mein rang laut aaye',
          translation: 'Colours come rushing back to the grey day'
        },
        {
          text: 'छत पर बैठे, हम गुनगुनाएँ',
          roman: 'Chhat par baithe, hum gungunaayein',
          translation: 'Sitting on the rooftop, we hum along'
        },
        {
          section: 'Bridge',
          text: 'चाय की भाप में चेहरे उभरे',
          roman: 'Chai ki bhaap mein chehre ubhre',
          translation: 'Faces rose through the steam of our tea'
        },
        {
          text: 'हर बीती शाम मुस्कुरा उठी',
          roman: 'Har beeti shaam muskura uthi',
          translation: 'Every bygone evening smiled again'
        },
        {
          section: 'Chorus',
          text: 'बारिश के रंग, ओ बारिश के रंग',
          roman: 'Barish ke rang, o barish ke rang',
          translation: 'The colours of rain, oh, the colours of rain'
        },
        {
          text: 'हर गली में रंग लौट आए',
          roman: 'Har gali mein rang laut aaye',
          translation: 'Colours come rushing back to every lane'
        },
        {
          section: 'Outro',
          text: 'ये रंग अब जाने न पाएँ',
          roman: 'Ye rang ab jaane na paayein',
          translation: 'May these colours never leave us now'
        }
      ]
    },
    {
      id: 'chaand-ki-guftagu',
      lang: 'ur',
      langName: 'Urdu',
      nativeName: 'اردو',
      title: 'Chaand Ki Guftagu',
      titleNative: 'چاند کی گفتگو',
      artist: 'Zoya Rahim',
      album: 'Raat, Aaina',
      year: 2026,
      genre: 'Ghazal Pop',
      sound: 'ghazal',
      bpm: 86,
      rootPc: 3,
      mode: 'yaman',
      keyLabel: 'E♭ Yaman',
      mood: 'Dreamy',
      moodLine: 'Velvet & moonlit',
      paletteId: 'chandni-raat',
      motif: 'stars',
      description: 'After the mehfil empties, a sleepless heart and a smiling moon trade secrets through the velvet hours before dawn.',
      introBars: 4,
      beatsPerLine: 8,
      outroBars: 2,
      lines: [
        {
          section: 'Verse 1',
          text: 'محفل تو رخصت ہو چکی ہے',
          roman: 'Mehfil to rukhsat ho chuki hai',
          translation: 'The gathering has taken its leave'
        },
        {
          text: 'خاموشی اوڑھے رات کھڑی ہے',
          roman: 'Khamoshi odhe raat khadi hai',
          translation: 'The night stands wrapped in silence'
        },
        {
          text: 'کھڑکی سے چاند مسکراتا ہے',
          roman: 'Khirki se chaand muskurata hai',
          translation: 'The moon smiles through the window'
        },
        {
          text: 'دل اب تجھی سے بات کرتا ہے',
          roman: 'Dil ab tujhi se baat karta hai',
          translation: 'Now the heart talks only with you'
        },
        {
          section: 'Pre-Chorus',
          text: 'تھوڑی سی بات اور، تھوڑی سی رات',
          roman: 'Thodi si baat aur, thodi si raat',
          translation: 'A little more talk, a little more night'
        },
        {
          section: 'Chorus',
          text: 'چاند کی گفتگو جاری رہے',
          roman: 'Chaand ki guftagu jaari rahe',
          translation: "May the moon's conversation carry on"
        },
        {
          text: 'دل کا آئینہ روشن ہی رہے',
          roman: 'Dil ka aaina roshan hi rahe',
          translation: "May the heart's mirror stay bright"
        },
        {
          text: 'ہر خواب چراغ بن کر جلے',
          roman: 'Har khwab charagh ban kar jale',
          translation: 'May every dream turn into a lamp and glow'
        },
        {
          section: 'Bridge',
          text: 'کچھ دردِ دل کی باتیں باقی ہیں',
          roman: 'Kuch dard-e-dil ki baatein baqi hain',
          translation: 'A few heartaches are still left to tell'
        },
        {
          text: 'اور چاند ہی تو ہمسفر ہے',
          roman: 'Aur chaand hi to humsafar hai',
          translation: 'And the moon alone walks beside me'
        },
        {
          section: 'Chorus',
          text: 'چاند کی گفتگو جاری رہے',
          roman: 'Chaand ki guftagu jaari rahe',
          translation: "May the moon's conversation carry on"
        },
        {
          text: 'ہر چراغِ دل روشن رہے',
          roman: 'Har charagh-e-dil roshan rahe',
          translation: 'May every lamp of the heart stay lit'
        },
        {
          section: 'Outro',
          text: 'تاروں سے کہو، صبح نہ لائیں',
          roman: 'Taron se kaho, subah na laayein',
          translation: 'Tell the stars to hold the morning back'
        }
      ]
    },
    {
      id: 'sohni-dharti',
      lang: 'pa',
      langName: 'Punjabi',
      nativeName: 'ਪੰਜਾਬੀ',
      title: 'Sohni Dharti',
      titleNative: 'ਸੋਹਣੀ ਧਰਤੀ',
      artist: 'Jashan Sandhu',
      album: 'Pind Diyan Rahwan',
      year: 2026,
      genre: 'Punjabi Pop',
      sound: 'bhangra',
      bpm: 112,
      rootPc: 5,
      mode: 'bhairavi',
      keyLabel: 'F Bhairavi',
      mood: 'Joyful',
      moodLine: 'Sunlit & full-hearted',
      paletteId: 'saffron-static',
      motif: 'fields',
      description: 'A sun-drenched dash through mustard fields and a village fair, where the dhol, the soil and old friends all call you home.',
      introBars: 4,
      beatsPerLine: 8,
      outroBars: 2,
      lines: [
        {
          section: 'Verse 1',
          text: 'ਸਰੋਂ ਦੇ ਖੇਤ, ਸੁਨਹਿਰੀ ਲਹਿਰਾਂ',
          roman: 'Saron de khet, sunheri lehran',
          translation: 'Golden waves roll through the mustard fields'
        },
        {
          text: 'ਹਵਾ ਵਿਚ ਘੁਲਦੀ ਪੀਲੀ ਖੁਸ਼ਬੂ',
          roman: 'Hawa vich ghuldi peeli khushboo',
          translation: 'A yellow fragrance drifts upon the breeze'
        },
        {
          text: 'ਮੀਂਹ ਮਗਰੋਂ ਮਿੱਟੀ ਮਹਿਕਦੀ',
          roman: 'Meenh magron mitti mehakdi',
          translation: 'After rain, the very soil breathes sweet perfume'
        },
        {
          text: 'ਮੇਲੇ ਵਿਚ ਦੋਸਤ ਸੱਦਣ ਆਏ',
          roman: 'Mele vich dost saddan aaye',
          translation: 'Friends have come to call me to the fair'
        },
        {
          section: 'Pre-Chorus',
          text: 'ਢੋਲ ਵੱਜੇ ਤਾਂ ਦਿਲ ਵੀ ਨੱਚੇ',
          roman: 'Dhol vajje taan dil vi nachche',
          translation: 'When the dhol plays, even my heart dances'
        },
        {
          section: 'Chorus',
          text: 'ਸੋਹਣੀ ਧਰਤੀ, ਸੋਹਣੇ ਲੋਕ',
          roman: 'Sohni dharti, sohne lok',
          translation: 'Beautiful land, beautiful people'
        },
        {
          text: 'ਖੇਤਾਂ ਵਿਚ ਖਿੜੇ ਸੁਨਹਿਰੀ ਫੁੱਲ',
          roman: 'Khetaan vich khide sunheri phull',
          translation: 'Golden flowers are blooming in the fields'
        },
        {
          text: 'ਹੱਥ ਫੜ ਕੇ ਸਾਰੇ ਭੰਗੜਾ ਪਾਈਏ',
          roman: 'Hath phar ke saare bhangra paaiye',
          translation: "Hand in hand, let's all dance the bhangra"
        },
        {
          section: 'Bridge',
          text: 'ਇਹ ਮਿੱਟੀ ਮੇਰੀ ਪਹਿਚਾਣ ਪੁਰਾਣੀ',
          roman: 'Eh mitti meri pehchaan purani',
          translation: 'This soil is my age-old identity'
        },
        {
          text: 'ਇੱਥੇ ਹੀ ਮੇਰਾ ਦਿਲ ਦਾ ਟਿਕਾਣਾ',
          roman: 'Etthe hi mera dil da tikana',
          translation: 'Here, and only here, my heart belongs'
        },
        {
          section: 'Chorus',
          text: 'ਸੋਹਣੀ ਧਰਤੀ, ਸੋਹਣੇ ਲੋਕ',
          roman: 'Sohni dharti, sohne lok',
          translation: 'Beautiful land, beautiful people'
        },
        {
          text: 'ਢੋਲ ਦੀ ਤਾਲ ਤੇ ਸਾਰੇ ਨੱਚੀਏ',
          roman: 'Dhol di taal te saare nachiye',
          translation: "Let's all dance to the beat of the dhol"
        },
        {
          section: 'Outro',
          text: 'ਸੋਹਣੀ ਧਰਤੀ ਸਦਾ ਹੱਸਦੀ ਰਹੇ',
          roman: 'Sohni dharti sada hasdi rahe',
          translation: 'May our beautiful earth keep smiling forever'
        }
      ]
    }
  ];

  global.SARGAM_DEMOS = DEMOS;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = DEMOS;
  }
})(typeof window !== 'undefined' ? window : globalThis);

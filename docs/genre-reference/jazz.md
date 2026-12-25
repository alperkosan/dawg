# jazz
_modern jazz and jazz fusion_

Modern jazz ve jazz fusion, canlı akustik davul (kick, snare, ride, hi-hat), üflemeliler, Rhodes ve akustik/elektrik bas temeli üzerine analog ve poly synth katmanlarını ören, doğaçlama kökenli uzun süitlerden (3:02–13+ dk) sıkı groove odaklı parçalara uzanan bir türdür. Kuru ve yakın oda kayıtlarıyla yakalanan doğal akustik tınılar; kuru DI bas, tape doygunluğu, paralel sıkıştırma ve sentetik efekt kırılımlarıyla kontrastlanarak dinamik ve mekânsal açıdan zengin bir ses alanı yaratır.

**Tempo:** Ana tempo 81–166 BPM aralığındadır; half-time hissinde 59–80 BPM'e, double-time hissinde 162–280 BPM'e çıkabilir.
**Kaynakların boş bıraktığı:** Verilen gerçekler vokal kayıt ve miks zincirini, yardımcı perküsyon enstrümanlarının (shaker, conga vb.) ayrıntılı kullanımını ve hedef streaming loudness (LUFS) değerinin tam olarak kaç olması gerektiğini kapsamamaktadır.

## Davul sesleri

| Ses | Ağırlık | Nasıl | DAWG | Kaynak |
|---|---|---|---|---|
| kick_acoustic | belirleyici | Geleneksel caz tarzında ön rezonans derisi takılı bırakılarak daha yuvarlak, dolgun ve seçilebilir bir perdeye sahip ton elde edilir; dışarıdan Lauten Audio Clarion FC-357 ile mikrofonlanır, hafif ve yüksek akortlu olduğunda audio-to-MIDI ile altına ince bir sampled kick katmanlanır. 'Purple' (dolgun, kağıtsı) karakter için 300 Hz ve 2 kHz artırılır; MIDI programlamada velocity ~100 seviyesine düşürülür. | zayıf: Live_Kick, Live_Kick_Soft | [39](#b39) [43](#b43) [48](#b48) [51](#b51) [55](#b55) [65](#b65) |
| snare_acoustic | belirleyici | Üst ve alt deriler ayrı kanallara mikrofonlanır; üst mikrofon overhead'lerle faz hizalanır, alt mikrofonun polaritesi en dolgun ton bulunana kadar ters çevrilir. Ultra-kuru mikste reverb nadiren tek bir snare'e ayrılır; MIDI'de velocity ~100'e düşürülüp 2. vuruş vurgulanır ve grid snap kapatılarak çok düşük velocity'li ghost note'lar yerleştirilir. | zayıf: Live_Snare, Ghost | [44](#b44) [48](#b48) [49](#b49) [52](#b52) |
| hat_acoustic | belirleyici | 2. ve 4. vuruşlar vurmalı kapalı hi-hat yerine sol ayak hi-hat pedalı sesiyle vurgulanır; baget temas noktasından birkaç inç uzağa bass roll-off açık bir condenser mikrofon konur. Sekizlik hi-hat'ler Velocity Random 15–20 ile insancıllaştırılır ve 600 ms decay, %24 dry/wet ve dahili chorus içeren reverb ile genişletilir. | zayıf: Live_Hat, Soft, Half, Pedal | [47](#b47) [53](#b53) [67](#b67) |
| ride | belirleyici | Caz ritim bölümünü tekrarlayan sekizlik kalıbıyla sürükler; parlak ve sert zil tınılarını doğal biçimde yumuşatmak için ribbon overhead mikrofonlar kullanılır ve perçinli (riveted) zillerin aşırı sıkıştırma nedeniyle 320 kbps codec'lerde bozulmamasına dikkat edilir. | zayıf: Live_Ride, Bell | [45](#b45) [53](#b53) [66](#b66) |
| snare_brush | bir kez | Caz ritim bölümünü sürmek için fırçalı davul kiti (ör. Superior Drummer 2 Brushes) ile tekrarlayan sekizlik ride ve fırça dokusu olarak kullanılır. | yok | [45](#b45) |
| toms | bir kez | Her bir tom kendi Lauten Audio LA-220 condenser mikrofonuyla ayrı ayrı kaydedilir. | zayıf: Live_High_Tom, Low_Tom | [40](#b40) |

## Enstrümanlar

| Ses | Ağırlık | Nasıl | DAWG | Kaynak |
|---|---|---|---|---|
| brass_section | belirleyici | Doğal akustik üflemeli imzası taşır; canlı oda sızıntısını azaltmak için dar açılı LS-208 mikrofonlar veya çoklu mikrofon seçenekleriyle kaydedilir, sert rezonanslar Soothe 2 ile yumuşatılır ve streaming codec bozulmasını önlemek için aşırı sıkıştırılmaz. | zayıf: Gold Brass (synth) | [33](#b33) [37](#b37) [41](#b41) [66](#b66) |
| electric_bass | belirleyici | Tamamen kuru ve sönük direct-injection (DI) bas ile sıcaklık ve amfi karakteri için Ampeg B15 üzerinden reamp edilen bas arasında değişir; fusion düzenlemelerde kick veya snare ile hizalanan katmanlı bas yapısı kurar. | yok | [33](#b33) [35](#b35) [70](#b70) |
| rhodes | yaygın | Fender Rhodes Mark I, sıcaklık ve ton şekillendirme için JHS Colour Box preamp/EQ üzerinden geçirilir ve tonu Gullfoss ile dinamik olarak dengelenir. | iyi: Rhodes Mk I | [36](#b36) [59](#b59) |
| upright_bass | yaygın | Köprüye monte Audio-Technica ATM35 mikrofon (1,3 kHz kesilmiş ve 2,7:1 sıkıştırılmış) ile ses deliğinden 18–24 inç uzaktaki işlenmemiş Rode NT1 mikrofon harmanlanır; davuldan 10 feet uzaktayken faz hizalaması için davul bus'ı 10 ms geciktirilir. | iyi: Upright Bass | [54](#b54) [63](#b63) |
| sax | yaygın | Canlı grup düzenlemelerinde öne çıkan solo ve armoni enstrümanıdır; yakın mikrofonlanan (Sennheiser MD421 MkII) ince tınılı saksafon 240 Hz civarı artırılarak ısıtılır, 1,5 kHz düşürülür ve 3:1 hafif compression ile dolgunlaştırılır. | zayıf: Breath Reed (synth) | [30](#b30) [56](#b56) |
| warm_poly_synth | yaygın | Sequential Prophet 6 üzerinde stereo panning, aftertouch ve filtreye atanmış expression pedalıyla geniş ve ifadeli synth akorları üretilir; ayrıca Omnisphere/Keyscape eklentileriyle breakdown ve sentetik delay'li stab'ler çalınır. | iyi: Neon Poly | [33](#b33) [42](#b42) [61](#b61) |
| grand_piano | yaygın | Zıt bölümlerde (4:35–5:55) mekânsal ayrım yaratmak için davul setiyle karşıt yönlere panlanan piyano riff'leri ve Keyscape tabanlı klavye partisyonları olarak yer alır. | iyi: Grand Piano | [34](#b34) [42](#b42) |
| synth_bass | yaygın | MIDI klavye üzerinden Keyscape/Omnisphere ile programlanır veya 5/4 ölçüde 166 BPM'de Electric FM Wow Bass, Sub Stomach ve Electric Nylon Guitar preset'leri birleştirilerek üç katmanlı fusion bası kurulur. | iyi: Punch, Pulse, Chrome Bass | [42](#b42) [70](#b70) |
| trumpet | bir kez | Solo trompet kayıtları Lauten Audio Atlantis FC-387 mikrofon ile yakalanır. | yok | [41](#b41) |
| mono_lead | bir kez | Akıcı fusion lead çizgileri için Moog Grandmother'ın testere dişi (sawtooth) dalgası az miktarda spring reverb ile kullanılır. | iyi: West Coast Lead | [60](#b60) |
| nylon_guitar | bir kez | Electric Nylon Guitar preset'i olarak üç katmanlı fusion basının bir parçası şeklinde kick ve snare vuruşlarına hizalanarak kullanılır. | iyi: Spanish Guitar | [70](#b70) |

## Ritim hissi

- 4/4 ölçü temel olmakla birlikte 5/4 gibi aksak ölçüler ve half-time ile double-time hisleri arasında geçişler kullanılır. [6](#b6) [8](#b8) [12](#b12) [13](#b13) [17](#b17) [20](#b20)
- Caz swing hissi, DAW'da quantize Swing değerini %100'e ayarlayıp off-beat sekizlik notaları kaydırarak veya ride zilinde tekrarlayan sekizlik kalıbıyla oluşturulur. [45](#b45) [46](#b46)
- Programlanan davullarda 8 tick'e kadar Random Quantise, hi-hat'lerde 15–20 Velocity Random ve grid snap kapatılarak yerleştirilen çok düşük velocity'li snare ghost note'larıyla insani akış sağlanır. [49](#b49) [67](#b67)
- MIDI kick ve snare velocity'leri maksimumdan ~100'e düşürülüp elle çeşitlendirilir (genelde 2. vuruş vurgulanır) ve 2. ile 4. vuruşlar sol ayak hi-hat pedalıyla işaretlenir. [47](#b47) [48](#b48)
- Bas notaları kick veya snare vuruşlarıyla hizalanır ve akor armonileri vokal melodisinin etrafında örülerek groove inşa edilir. [3](#b3) [70](#b70)

## Miks

- Halı, kapalı perde, duvarlara yaslı şilteler ve gobo olarak yorganlarla kuru ve yakın bir davul odası elde edilir; miks ultra-kuru tutularak davul ve tuşlulara hiç reverb verilmez, reverb yalnız vokale ve nadiren tek bir snare'e uygulanır. [1](#b1) [44](#b44) [50](#b50)
- Tek odalı çoklu mikrofon kaydında yakın davul bus'ı ileri geciktirilir (ör. kontrbas davuldan 10 feet uzaktayken 10 ms); snare üst mikrofonu overhead'lerle faz hizalanır ve alt mikrofonun polaritesi en dolgun ton bulunana kadar ters çevrilir. [52](#b52) [63](#b63)
- Minimal kurulumda akustik davul 1 overhead ve 1 kick mikrofonuyla (bazen iPhone mikrofonuyla) kaydedilip tüm davul kanallarına sıkıştırma ve faz bozulması için tape emulation uygulanır; alternatif olarak canlı davullar BOSS KM60 mikserden geçirilen Roland TR-8S ve Boss RE-20 Space Echo ile katmanlanır. [43](#b43) [62](#b62)
- Oda sızıntısını bozmadan davula snap eklemek için insert mix düğmesi yerine paralel aux send (orta attack, hızlı release ayarlı 1176 tarzı kompresör) kullanılır; davul bus'ı sidechain EQ'su 190 Hz'den high-pass edilmiş, en yavaş attack, 2–3 dB gain reduction ve ~4 dB makeup gain ayarlı Glue Compressor ile toplanır. [64](#b64) [69](#b69)
- Enstrüman bazında DI bas Ampeg B15'ten reamp edilir; saksafonda 240 Hz artırılıp 1,5 kHz kesilir ve 3:1 sıkıştırılır; üflemeli sertlikleri Soothe 2 ile, Rhodes tonu Gullfoss ile şekillendirilir; kick'te 300 Hz ve 2 kHz artırılarak 'purple' karakter elde edilir. [35](#b35) [36](#b36) [37](#b37) [56](#b56) [65](#b65)
- Karşıt bölümlerde piyano riff'i ve davul seti zıt yönlere panlanır (4:35–5:55); doğal akustik davul ve üflemeliler, tamamen kuru DI bas (2:00), synth breakdown (6:09) ve klavye stab'lerindeki sentetik delay efektleriyle (0:45, 3:56) kontrastlanır. [33](#b33) [34](#b34)
- Stereo mix bus sırasıyla BAX EQ, SSL Bus Compressor (2:1 oran, tepelerde 2–3 dB gain reduction, 350 Hz'de 1 dB kesinti), Slate Virtual Tape Machine, Gullfoss EQ ve FabFilter Pro-L2 veya Waves L1 limiter üzerinden işlenir. [38](#b38) [58](#b58)
- Aşırı sıkıştırılmış brass ve perçinli ziller 320 kbps streaming codec'lerinde belirgin biçimde bozulduğu için miksleri agresif -9 LU seviyelerine itmekten kaçınılır ve Codec Preview ile kontrol edilir. [66](#b66)

## Parçalar ve kaynaklı bilgiler

### Yussef Kamaal - Lowrider (2016)

- Kaynak bulunamadı.

### Kamasi Washington - Truth (2017)

- <a id="b9"></a>[9] Düzen: 13-plus-minute closing piece occupying an entire side of vinyl ([kaynak](https://www.treblezine.com/36951-kamasi-washington-harmony-of-difference-review/))
- <a id="b10"></a>[10] Düzen: Concluding suite that combines and layers musical elements from all five preceding tracks on the EP ([kaynak](https://www.treblezine.com/36951-kamasi-washington-harmony-of-difference-review/))

### Sons of Kemet - My Queen Is Harriet Tubman (2018)

- <a id="b16"></a>[16] Tempo: The track has a tempo of 140 BPM. ([kaynak](https://songbpm.com/@sons-of-kemet/my-queen-is-harriet-tubman-XVYADlEsn4))
- <a id="b17"></a>[17] Tempo: The rhythm can also be felt in half-time at 70 BPM or double-time at 280 BPM. ([kaynak](https://songbpm.com/@sons-of-kemet/my-queen-is-harriet-tubman-XVYADlEsn4))
- <a id="b18"></a>[18] Ton: The track is in the key of B minor. ([kaynak](https://songbpm.com/@sons-of-kemet/my-queen-is-harriet-tubman-XVYADlEsn4))
- <a id="b19"></a>[19] Düzen: The track runs 5 minutes and 38 seconds long. ([kaynak](https://songbpm.com/@sons-of-kemet/my-queen-is-harriet-tubman-XVYADlEsn4))
- <a id="b20"></a>[20] Düzen: The track uses a 4/4 time signature with 4 beats per bar. ([kaynak](https://songbpm.com/@sons-of-kemet/my-queen-is-harriet-tubman-XVYADlEsn4))

### Snarky Puppy - Xavi (2019)

- <a id="b11"></a>[11] Tempo: The track has a primary tempo of 160 BPM. ([kaynak](https://songbpm.com/@snarky-puppy/xavi-22f225e1-dc9a-43fd-9714-72bac6002102))
- <a id="b12"></a>[12] Tempo: The groove can also be felt in half-time at 80 BPM. ([kaynak](https://songbpm.com/@snarky-puppy/xavi-22f225e1-dc9a-43fd-9714-72bac6002102))
- <a id="b13"></a>[13] Tempo: The meter is listed as 4 beats per bar. ([kaynak](https://songbpm.com/@snarky-puppy/xavi-22f225e1-dc9a-43fd-9714-72bac6002102))
- <a id="b14"></a>[14] Ton: The tonal center is G in a major mode. ([kaynak](https://songbpm.com/@snarky-puppy/xavi-22f225e1-dc9a-43fd-9714-72bac6002102))
- <a id="b15"></a>[15] Düzen: The studio recording runs 9 minutes and 31 seconds long. ([kaynak](https://songbpm.com/@snarky-puppy/xavi-22f225e1-dc9a-43fd-9714-72bac6002102))

### Thundercat - Dragonball Durag (2020)

- <a id="b21"></a>[21] Tempo: The track has a tempo of 81 BPM. ([kaynak](https://songbpm.com/@thundercat/dragonball-durag))
- <a id="b22"></a>[22] Tempo: The 81 BPM groove can also be counted in double-time at 162 BPM. ([kaynak](https://songbpm.com/@thundercat/dragonball-durag))
- <a id="b23"></a>[23] Ton: The track is in the key of D major. ([kaynak](https://songbpm.com/@thundercat/dragonball-durag))
- <a id="b24"></a>[24] Düzen: The track runs 3 minutes and 2 seconds in 4/4 time. ([kaynak](https://songbpm.com/@thundercat/dragonball-durag))
- <a id="b25"></a>[25] Düzen: The time signature is 4 beats per bar. ([kaynak](https://songbpm.com/@thundercat/dragonball-durag))
- <a id="b26"></a>[26] Ekip: Released on the album It Is What It Is, dated January 1, 2020 on Apple Music. ([kaynak](https://music.apple.com/us/song/dragonball-durag/1494467045))
- <a id="b27"></a>[27] Ekip: Served as the second single from the album It Is What It Is. ([kaynak](https://bassmagazine.com/thundercat-releases-dragonball-durag-remix/))
- <a id="b28"></a>[28] Ekip: Later received an official remix featuring Smino and Guapdad 4000. ([kaynak](https://bassmagazine.com/thundercat-releases-dragonball-durag-remix/))

### Floating Points, Pharoah Sanders & The London Symphony Orchestra - Movement 6 (2021)

- Kaynak bulunamadı.

### DOMi & JD BECK - SMiLE (2022)

- <a id="b1"></a>[1] Miks: The track originated during their first sessions in a soundproofed, windowless garage at JD's family home in a Dallas suburb. ([kaynak](https://www.bluenote.com/spotlight/domi-jd-beck-not-tight/))
- <a id="b2"></a>[2] Vokal: JD Beck sang the main melody during the initial writing session for the track. ([kaynak](https://www.bluenote.com/spotlight/domi-jd-beck-not-tight/))
- <a id="b3"></a>[3] Düzen: DOMi Louna harmonized chords around JD's vocal melody and they built the groove from there. ([kaynak](https://www.bluenote.com/spotlight/domi-jd-beck-not-tight/))
- <a id="b4"></a>[4] Ekip: Served as the lead single for the album NOT TiGHT. ([kaynak](https://www.bluenote.com/spotlight/domi-jd-beck-not-tight/))

### Yussef Dayes - Black Classical Music (2023)

- <a id="b29"></a>[29] Düzen: Designed as an album-opening jazz epic rooted in the lineage of improvised music and used as the band's live show opener. ([kaynak](https://music.apple.com/us/album/black-classical-music/1683439010))
- <a id="b30"></a>[30] Enstrüman: Recorded with Yussef Dayes's live band featuring Charlie Stacey on keys and Venna on saxophone. ([kaynak](https://music.apple.com/us/album/black-classical-music/1683439010))
- <a id="b31"></a>[31] Düzen: Features epic jazz harmonies on the title track. ([kaynak](https://music.apple.com/us/album/black-classical-music/1683439010))
- <a id="b32"></a>[32] Tempo: Listed at 155 BPM in key A♯/B♭ with a duration of 5:19. ([kaynak](https://songbpm.com/@yussef-dayes))

### Ezra Collective - God Gave Me Feet for Dancing (2024)

- <a id="b5"></a>[5] Vokal: Features London vocalist Yazmin Lacey. ([kaynak](https://www.thelineofbestfit.com/news/ezra-collective-announce-forthcoming-album-dance-no-ones-watching))
- <a id="b6"></a>[6] Tempo: Tempo is 118 BPM (59 BPM half-time, 236 BPM double-time). ([kaynak](https://songbpm.com/@ezra-collective/god-gave-me-feet-for-dancing-feat-yazmin-lacey-ijzof))
- <a id="b7"></a>[7] Ton: Key is G minor. ([kaynak](https://songbpm.com/@ezra-collective/god-gave-me-feet-for-dancing-feat-yazmin-lacey-ijzof))
- <a id="b8"></a>[8] Düzen: 4/4 time signature with a 3:59 runtime. ([kaynak](https://songbpm.com/@ezra-collective/god-gave-me-feet-for-dancing-feat-yazmin-lacey-ijzof))

### Snarky Puppy & Metropole Orkest - Waves Upon Waves (2025)

- Kaynak bulunamadı.

### Yapım rehberleri

- <a id="b33"></a>[33] mix_space: Contrast natural acoustic drum and horn signatures with totally dead direct-injection bass (2:00) and synth breakdown (6:09), plus synthetic delay effects on keyboard stabs (0:45, 3:56). ([kaynak](https://www.soundonsound.com/people/mix-review-0917))
- <a id="b34"></a>[34] Düzen: Opposition-pan the piano riff and drum kit in contrasting sections (4:35-5:55) to create spatial separation. ([kaynak](https://www.soundonsound.com/people/mix-review-0917))
- <a id="b35"></a>[35] Bas: Reamp the bass DI signal through an Ampeg B15 amplifier for warmth and amp character. ([kaynak](https://www.puremix.com/library/start-to-finish/-/snarky-puppy-from-live-to-atmos/episode-8))
- <a id="b36"></a>[36] harmony_instrument: Shape the tone of the Fender Rhodes electric piano dynamically using Gullfoss. ([kaynak](https://www.puremix.com/library/start-to-finish/-/snarky-puppy-from-live-to-atmos/episode-8))
- <a id="b37"></a>[37] lead: Record horns with multiple microphone options and tame harsh resonances using Soothe 2. ([kaynak](https://www.puremix.com/library/start-to-finish/-/snarky-puppy-from-live-to-atmos/episode-8))
- <a id="b38"></a>[38] mix_compression: Process the stereo mix bus in order through BAX EQ, SSL Bus Compressor, Slate Virtual Tape Machine, Gullfoss EQ, and FabFilter Pro-L2 Limiter. ([kaynak](https://www.puremix.com/library/start-to-finish/-/snarky-puppy-from-live-to-atmos/episode-8))
- <a id="b39"></a>[39] kick: Use a Lauten Audio Clarion FC-357 outside the kick drum and utilize built-in mic filters/roll-offs when no external EQ is used on input. ([kaynak](https://www.mixonline.com/recording/music-production/snarky-puppy-lauten-microphopnes))
- <a id="b40"></a>[40] percussion: Record each tom with its own Lauten Audio LA-220 condenser microphone. ([kaynak](https://www.mixonline.com/recording/music-production/snarky-puppy-lauten-microphopnes))
- <a id="b41"></a>[41] percussion: Capture percussion overheads and solo trumpet with Lauten Audio Atlantis FC-387 microphones, and use tight-pattern LS-208 mics on horns and talk-box to minimize live-room bleed. ([kaynak](https://www.mixonline.com/recording/music-production/snarky-puppy-lauten-microphopnes))
- <a id="b42"></a>[42] harmony_instrument: Program 99% of bass and keyboard parts via a 49-key MIDI controller driving Spectrasonics Keyscape and Omnisphere plugins. ([kaynak](https://www.musicradar.com/news/domi-jd-beck-interview))
- <a id="b43"></a>[43] kick: Record acoustic drums minimally with one overhead mic and one kick mic (plus occasional iPhone mic), applying tape emulation for compression and phase distortion across every drum channel. ([kaynak](https://www.musicradar.com/news/domi-jd-beck-interview))
- <a id="b44"></a>[44] mix_space: Keep the mix ultra-dry with zero reverb on drums or keys, reserving reverb solely for vocals and occasionally one snare. ([kaynak](https://www.musicradar.com/news/domi-jd-beck-interview))
- <a id="b45"></a>[45] hats_cymbals: Drive the jazz rhythm section with a repeating eighth-note pattern on the ride cymbal (e.g., Superior Drummer 2 Brushes kit). ([kaynak](https://www.musicradar.com/tuition/tech/how-to-program-a-jazz-drum-beat-in-midi-582172))
- <a id="b46"></a>[46] groove_swing: Create jazz swing by setting the DAW quantize Swing amount to 100% to displace off-beat eighth notes. ([kaynak](https://www.musicradar.com/tuition/tech/how-to-program-a-jazz-drum-beat-in-midi-582172))
- <a id="b47"></a>[47] hats_cymbals: Emphasize beats 2 and 4 with a left-foot hi-hat pedal sound rather than a struck closed hi-hat or snare. ([kaynak](https://www.musicradar.com/tuition/tech/how-to-program-a-jazz-drum-beat-in-midi-582172))
- <a id="b48"></a>[48] snare_clap: Reduce MIDI kick and snare velocities from maximum down to around 100 and vary hits manually (often accenting beat 2) for realistic dynamics. ([kaynak](https://www.musicradar.com/tuition/tech/how-to-program-a-jazz-drum-beat-in-midi-582172))
- <a id="b49"></a>[49] groove_swing: Humanize programmed drums using Random Quantise up to 8 ticks, and disable grid snapping to place very low-velocity snare ghost notes. ([kaynak](https://www.musicradar.com/tuition/tech/how-to-program-a-jazz-drum-beat-in-midi-582172))
- <a id="b50"></a>[50] mix_space: Achieve a dry, intimate drum room by recording on carpet with closed curtains, mattresses leaned against walls to absorb highs, and duvets over mic stands as gobos. ([kaynak](https://musictech.com/tutorials/perfect-beats-2/))
- <a id="b51"></a>[51] kick: Leave the front resonant skin on the kick drum in traditional jazz style for a rounder, boomy tone with a discernible pitch. ([kaynak](https://musictech.com/tutorials/perfect-beats-2/))
- <a id="b52"></a>[52] snare_clap: Mic snare top and bottom on separate channels, phase-align the top mic with overheads, then invert the bottom mic polarity until the tone is fattest. ([kaynak](https://musictech.com/tutorials/perfect-beats-2/))
- <a id="b53"></a>[53] hats_cymbals: Place a condenser mic a few inches from the hi-hat stick impact point with bass roll-off enabled; use ribbon overheads to naturally tame bright, trashy cymbals. ([kaynak](https://musictech.com/tutorials/perfect-beats-2/))
- <a id="b54"></a>[54] Bas: Blend a bridge-mounted Audio-Technica ATM35 with a Rode NT1 18-24 inches from the sound hole; dip 1.3 kHz and compress 2.7:1 on the bridge mic while leaving the distant mic unprocessed. ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-remixing-jazz-session))
- <a id="b55"></a>[55] kick: Reinforce a high-tuned, lightweight acoustic jazz kick by converting its audio to MIDI and layering a subtle sampled kick underneath to add low-end weight. ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-remixing-jazz-session))
- <a id="b56"></a>[56] lead: Thicken a thin, close-miked saxophone (Sennheiser MD421 MkII) by boosting warmth around 240 Hz, dipping 1.5 kHz, and applying light 3:1 compression. ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-remixing-jazz-session))
- <a id="b57"></a>[57] mix_space: Pan drum overheads to 9 o'clock and 3 o'clock rather than hard L/R, and use a live jazz-club convolution reverb IR to preserve an intimate club soundstage. ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-remixing-jazz-session)) ⚠ sayı sayfada bulunamadı
- <a id="b58"></a>[58] mix_compression: Apply an SSL Stereo Bus Compressor at a 2:1 ratio for 2-3 dB gain reduction on peaks, dip 350 Hz by 1 dB for low-mid clarity, and catch peaks with a Waves L1 limiter. ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-remixing-jazz-session))
- <a id="b59"></a>[59] harmony_instrument: Run a Fender Rhodes Mark I through a JHS Colour Box preamp/EQ for tone and warmth. ([kaynak](https://www.attackmagazine.com/features/my-studio/close-counters-sawtooths-spikey-plant-infused-disco/))
- <a id="b60"></a>[60] lead: Use a Moog Grandmother sawtooth wave with a touch of spring reverb for juicy fusion lead lines. ([kaynak](https://www.attackmagazine.com/features/my-studio/close-counters-sawtooths-spikey-plant-infused-disco/))
- <a id="b61"></a>[61] harmony_instrument: Generate wide, expressive synth chords on a Sequential Prophet 6 using stereo panning, aftertouch, and an expression pedal assigned to the filter. ([kaynak](https://www.attackmagazine.com/features/my-studio/close-counters-sawtooths-spikey-plant-infused-disco/))
- <a id="b62"></a>[62] percussion: Layer live acoustic drum takes with a Roland TR-8S loaded with custom samples, summed through a vintage BOSS KM60 6-channel mixer for crunch and a Boss RE-20 Space Echo on the send. ([kaynak](https://www.attackmagazine.com/features/my-studio/close-counters-sawtooths-spikey-plant-infused-disco/))
- <a id="b63"></a>[63] mix_space: Correct single-room multi-mic phase alignment by delaying the closer drum bus forward (e.g., 10 ms when the double bass is 10 feet from the drums). ([kaynak](https://izotope.com/community/blog/9-tips-for-mixing-jazz))
- <a id="b64"></a>[64] mix_compression: Use parallel aux sends rather than insert mix knobs—such as an 1176-style compressor with medium attack and fast release—to add drum snap without disrupting room bleed. ([kaynak](https://izotope.com/community/blog/9-tips-for-mixing-jazz))
- <a id="b65"></a>[65] mix_eq: Translate a request for a "purple" (flubby, papery) kick drum sound into an EQ boost at 300 Hz and 2 kHz. ([kaynak](https://izotope.com/community/blog/9-tips-for-mixing-jazz))
- <a id="b66"></a>[66] mix_loudness: Avoid pushing jazz mixes to aggressive -9 LU levels and check with a Codec Preview, as 320 kbps streaming codecs audibly distort over-compressed brass and riveted cymbals. ([kaynak](https://izotope.com/community/blog/9-tips-for-mixing-jazz))
- <a id="b67"></a>[67] hats_cymbals: Humanize eighth-note hi-hats with Velocity Random 15-20 and widen them using reverb with a 600 ms decay time, 24% dry/wet, and internal chorus. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/programming-drum-n-bass-in-5-4-time-signature/))
- <a id="b68"></a>[68] snare_clap: Layer a rim-like main snare with an acoustic flammed snare at the end of bars 4 and 8, using reverb with an 868 ms decay time at 11% wet. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/programming-drum-n-bass-in-5-4-time-signature/)) ⚠ sayı sayfada bulunamadı
- <a id="b69"></a>[69] mix_compression: Glue the drum bus with a Glue Compressor whose sidechain EQ is high-passed at 190 Hz (so the kick triggers less), slowest attack, 2-3 dB gain reduction, and ~4 dB makeup gain. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/programming-drum-n-bass-in-5-4-time-signature/))
- <a id="b70"></a>[70] Bas: Construct a three-layer fusion bass by combining Electric FM Wow Bass, Sub Stomach, and Electric Nylon Guitar presets, aligning notes with kick or snare hits in 5/4 at 166 BPM. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/programming-drum-n-bass-in-5-4-time-signature/))

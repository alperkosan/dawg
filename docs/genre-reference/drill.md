# drill
_drill (UK, New York, Jersey club-influenced)_

Drill; klostrofobik ve karanlık bir atmosferde, genellikle minör tonda 1-4 akorla kurulan gerilimli armoniyi, kick'in önceliklendirildiği ve kayan (glide) 808 basların desteklediği sert bir ritmik yapıyla birleştirir. Grime kökenli senkoplu hi-hat'ler, aksak snare yerleşimleri ve vokali öne çıkaran ham miks yaklaşımıyla UK, Bronx ve Jersey Club esintili hızlı veya yavaş kurulan alt türlere ayrılır.

**Tempo:** Genellikle 130-140 BPM (halftime hissiyatıyla 70-71 BPM) aralığında seyreder; 141-144 BPM örnekleri görülür, Bronx drill'de 107.8 BPM ve Jersey drill'de 140-160 BPM (en az 130 BPM) hızlara çıkar.
**Kaynakların boş bıraktığı:** Verilen bilgiler; akustik veya elektronik yardımcı perküsyonların (örneğin shaker, tef) standart kullanımını, mastering LUFS hedeflerini ve gitar ya da yaylı gibi melodik enstrümanların ayrıntılı EQ veya miks zincirlerini kapsamamaktadır.

## Davul sesleri

| Ses | Ağırlık | Nasıl | DAWG | Kaynak |
|---|---|---|---|---|
| kick_punch | belirleyici | Mikste 808 yerine önde yer alır ve hiç low-cut uygulanmaz; 60-100 Hz temel frekansına sahiptir, 0% swing ve maksimum velocity ile sert vuruş (knock) sağlayacak şekilde ~3 saniye sampler release ile programlanır. | zayıf: Trap_Punch_Kick | [48](#b48) [57](#b57) [69](#b69) [79](#b79) |
| hat_808 | belirleyici | Trap'e kıyasla daha seyrek ama senkoplu ve grime kalıplı çalınır; Fade In ile transient yumuşatılıp -13 st transpoze, %64 Spread ve %79-%100 Vel>Vol ile roll'larda sekme kazandırılır, ikincil katman 0.18 ms attack, 17L pan ve -9.0 dB seviyede otomasyonla kullanılır. | zayıf: Trap_Hat_Tight, Accent | [38](#b38) [43](#b43) [53](#b53) [54](#b54) [59](#b59) [60](#b60) |
| snare_808 | belirleyici | One-shot kuyruğu hafif kısaltılarak temizlenir ve son barda ghost note eklenir; Tube distorsiyonla (+9 dB input, max drive, character 6, -5 dB output) doyurulur, reverb kuyruklu katmanlarda 1.53 s release bırakılır. | zayıf: Trap_Snare | [52](#b52) [58](#b58) [66](#b66) [70](#b70) [75](#b75) [84](#b84) |
| clap | yaygın | Aksak (wonky) ritim kalıplarında snare ile birlikte kullanılır; Jersey drill'de ritmik dinamizm için off-beat'lere ekstra clap vuruşları eklenir. | zayıf: Trap_Clap, Hand_Clap | [66](#b66) [84](#b84) |
| open_hat | yaygın | GATE tetikleme modunda kullanılarak MIDI nota uzunluğuyla kesilir (ilk vuruşu kesip ikincisini uzatır) ve davul grubunda ear-candy öğesi olarak yer alır. | zayıf: Live_Open_Hat, Trap_Open_Hat | [56](#b56) [61](#b61) |
| foley_perc | yaygın | Ana hi-hat altına 20L panlı, -2 st transpoze ve %49 Vol<Vel ayarlı one-shot katmanlar, +1/-1 oktav triangle vuruşları ve Jersey drill'de yatak gıcırtısı ile silah efektleri gibi sample'lar eklenir. | zayıf: Trap_Perc | [55](#b55) [58](#b58) [61](#b61) [85](#b85) |
| fill_roll | yaygın | Son barlarda snare ghost note'ları, 1/16 ve 1/32 gridde hi-hat roll/triplet'leri ve bar sonundaki son hi-hat'in çiftlenmesiyle ritmik geçişler kurulur. | yok | [52](#b52) [53](#b53) [54](#b54) [59](#b59) [68](#b68) |
| toms | bir kez | Ear-candy perküsyon olarak 640 ms release süresiyle programlanıp ana davul grubuna dahil edilir. | zayıf: Live_High_Tom, Low_Tom | [61](#b61) |

## Enstrümanlar

| Ses | Ağırlık | Nasıl | DAWG | Kaynak |
|---|---|---|---|---|
| bass_808_glide | belirleyici | 30-60 Hz sub ağırlığı ve 200-500 Hz üst harmonikleriyle öne çıkar; ~130 ms attack, 1.00 ms decay, 13.7 ms release ve -7.43 dB sampler (-11.2 dB kanal) ayarlarıyla akortlanıp Note Expression veya 60 ms portamento glide (zero-crossing loop) ile kaydırılır. | iyi: Sub 808, Drill Glide | [37](#b37) [48](#b48) [64](#b64) [66](#b66) [71](#b71) [78](#b78) |
| grand_piano | belirleyici | Minör dizilerde (Natural, Harmonic veya Melodic minor) karanlık 1-4 akorlu yapılar kurar; +12 st katmanlanıp Half-time, Beat Repeat ve Auto Pan ile ya da 15ips teyp gürültüsü, wow/flutter, tüp distorsiyon, %50 reverb (~2 kHz odak) ve 400 Hz-4 kHz bandpass (-3 dB) ile işlenir. | iyi: Grand Piano | [63](#b63) [73](#b73) [76](#b76) [77](#b77) [85](#b85) |
| vocal_chop | belirleyici | Parça boyunca şiddeti değişen distorsiyon, reverse reverb, chop-out ve stutter efektleriyle işlenen sözsüz operatik vokal dokuları veya Jersey drill vokal kesitleri şeklinde yer alır. | yok | [18](#b18) [19](#b19) [23](#b23) [26](#b26) [50](#b50) [85](#b85) |
| analog_pad | yaygın | Sentezleyici katmanları veya Half-time ile işlenip kick'e sidechain edilmiş, 1 oktav alta kopyalanarak derinlik verilmiş pad dokuları olarak kullanılır. | iyi: Warm Pad, Noir Pad | [18](#b18) [62](#b62) |
| riser_impact_fx | yaygın | Enerjiyi artırmak için reverse reverb, chop-out ve stutter geçişlerinin yanı sıra Jersey drill'de riser ve downlifter efektleri kullanılır. | iyi: Riser, Impact | [50](#b50) [85](#b85) |
| sampled_loop | yaygın | Roland M-DC1 donanım modülünden 'Aaaah! (169)' sesi, film diyalog kesitleri, doğranmış enstrüman/vokal kesitleri ve karakteristik Jersey Club sample'ları kullanılır. | yok | [6](#b6) [20](#b20) [23](#b23) [26](#b26) [39](#b39) [85](#b85) |
| organ | bir kez | Cableguys Half-time (varsayılan) ile işlenir, kick'e sidechain edilir, alt ucu high-pass ile kesilip ~160 Hz civarı hafifçe artırılır ve 1 oktav aşağı kopyalanır. | zayıf: Gospel Organ (synth) | [62](#b62) |
| solo_violin_cello | bir kez | Ters çevrilip (reversed) doğranmış keman sample'ı olarak ana melodik unsuru oluşturur. | zayıf: Amber Bow (synth) | [39](#b39) |
| steel_acoustic_guitar | bir kez | Latin esintili melodik tarza sahip doğranmış (chopped-up) akustik gitar partisyonları olarak altyapıyı taşır. | yok | [23](#b23) [24](#b24) |

## Ritim hissi

- 130-140 BPM (veya 70-71 BPM yarım zaman) aralığında halftime hissiyatıyla ilerler; 4/4 ölçüde aksak snare/clap yerleşimi (örneğin 70 BPM'de beat 2, son 16'lık ve 2. ile 4. barlarda offbeat'ten 1/32 önce) kurulur. [32](#b32) [44](#b44) [45](#b45) [66](#b66) [70](#b70)
- Trap'ten daha seyrek olan senkoplu hi-hat'ler 1/16 gridde 'iki boşluk, iki boşluk, bir boşluk' grime kalıbını (veya 70 BPM 1/32 gridde vuruş başına 3 kapalı hi-hat'i) izler; roll, triplet ve %79-%100 Vel>Vol ile ritmik bounce yaratılır. [38](#b38) [43](#b43) [53](#b53) [54](#b54) [59](#b59) [66](#b66)
- 0% swing ile maksimum velocity'de tutulan kick, 4 barlık kalıpta beat 1, 3. vuruşun offbeat'i ve beat 4'e yerleşir; 2. barda 16'lık pickup ve 4. bar sonunda offbeat eklenir. [57](#b57) [69](#b69)
- Alt türlere göre groove değişir: sexy drill rüya gibi ama sarsak, yavaş kurulan bir ritimle drop'u parçanın ortasına (2. dakikaya) kadar geciktirebilirken; Jersey drill 140-160 BPM'de triplet hi-hat ve off-beat ek clap/snare'lerle hızlı senkop kurar. [9](#b9) [10](#b10) [11](#b11) [12](#b12) [16](#b16) [83](#b83)

## Miks

- Kick'e hiç low-cut yapılmaz; 20-25 Hz altı sub-sonik gürültü high-pass ile temizlenir ve 808'de kick'in temel frekansı olan 60-100 Hz bandında kick'e sidechain'li dinamik EQ oyuğu açılır. [48](#b48) [79](#b79)
- 808 baslar nota tutarlılığı için 4:1 oranında sıkıştırılıp kick'e sidechain edilir, ~120 Hz altı tamamen mono tutulur (üst harmonikler stereo kalabilir) ve seviyesi kick tepe değerlerinin hemen altında dengelenir. [78](#b78) [80](#b80) [81](#b81) [82](#b82)
- Temiz snare'ler Tube distorsiyonla (+9 dB input, max drive, character 6, -5 dB output) doyurulur, davul grubuna 200 Hz'de +3 dB low-shelf EQ eklenir ve tüm davullar varsayılan Drum Buss üzerinden geçirilir. [61](#b61) [75](#b75)
- Piyano, pad ve organ katmanları Half-time sonrası kick veya hi-hat'e sidechain edilir; yıkanmış piyanoda 400 Hz-4 kHz bandpass (-3 dB seviye düşüşü) uygulanıp enstrüman grubu EQ Eight, 8 barlık Auto Filter sweep ve Glue Compressor ile toplanır. [62](#b62) [63](#b63) [73](#b73)
- Rap vokallerinde (şarkı söyleme bölümleri dışında) pitch-tuning nadiren kullanılır; bunun yerine reverse reverb, chop-out, stutter ve parça boyunca şiddeti değişen vokal sample distorsiyonu tercih edilir. [19](#b19) [49](#b49) [50](#b50)
- Beat stem'leri genellikle ıslak ve önceden clip edilmiş teslim edilir; miks bus kompresörünün sidechain'inde high-pass filtre kullanılır, master zincirinde ise Drum Buss, EQ ve düşük frekans bandını koruyan multiband limiter ile vokale yer açmak için hafif genel seviye düşüşü uygulanır. [51](#b51) [65](#b65) [80](#b80) [82](#b82)

## Parçalar ve kaynaklı bilgiler

### 67 featuring Giggs - Let's Lurk (2016)

- <a id="b1"></a>[1] Ekip: Samples an instrumental co-produced by GottiOnEm and Mazza. ([kaynak](https://en.wikipedia.org/wiki/Let%27s_Lurk))
- <a id="b2"></a>[2] Ekip: GottiOnEm is affiliated with The Brigade production camp and On Da Beat Studio. ([kaynak](https://en.wikipedia.org/wiki/Let%27s_Lurk))
- <a id="b3"></a>[3] Ekip: Songwriting is credited to LD, ASAP, Dimzy, Monkey, and Giggs. ([kaynak](https://en.wikipedia.org/wiki/Let%27s_Lurk))
- <a id="b4"></a>[4] Düzen: The instrumental was produced by GottiOnEm and Mazza. ([kaynak](https://www.musicradar.com/news/the-beginners-guide-to-drill))
- <a id="b5"></a>[5] Düzen: The same instrumental was originally used by 86 on their track Lurk before 67 used it. ([kaynak](https://www.musicradar.com/news/the-beginners-guide-to-drill))
- <a id="b6"></a>[6] Enstrüman: Uses the 'Aaaah! (169)' sound-bite sample from the Roland M-DC1 hardware sound module. ([kaynak](https://www.9bills.co.uk/9-drill-songs-that-include-samples/))
- <a id="b7"></a>[7] Miks: The production is characterized by a sinister, claustrophobic sound. ([kaynak](https://www.musicradar.com/news/the-beginners-guide-to-drill))

### DigDat - Air Force (2018)

- <a id="b28"></a>[28] Ekip: Produced by CZRBeats and released via GRM Daily. ([kaynak](https://codamusic.me/artists/digdat/))

### Pop Smoke - Dior (2019)

- <a id="b34"></a>[34] Ekip: 808Melo produced, co-wrote, and programmed the track. ([kaynak](https://en.wikipedia.org/wiki/Dior_%28Pop_Smoke_song%29))
- <a id="b35"></a>[35] Ekip: Jack Baxter and Vic Wainstein served as recording engineers. ([kaynak](https://en.wikipedia.org/wiki/Dior_%28Pop_Smoke_song%29))
- <a id="b36"></a>[36] Miks: Jaycen Joshua mixed the song alongside DJ Riggins and Mike Seaberg, with Jacob Richards as assistant mixer. ([kaynak](https://en.wikipedia.org/wiki/Dior_%28Pop_Smoke_song%29))
- <a id="b37"></a>[37] Bas: The production features a prominent bass wobble characteristic of drill. ([kaynak](https://en.wikipedia.org/wiki/Dior_%28Pop_Smoke_song%29))
- <a id="b38"></a>[38] Davul: The drum programming highlights syncopated hi-hats. ([kaynak](https://en.wikipedia.org/wiki/Dior_%28Pop_Smoke_song%29))
- <a id="b39"></a>[39] Enstrüman: The main melodic element is a violin sample that is reversed and chopped up. ([kaynak](https://en.wikipedia.org/wiki/Dior_%28Pop_Smoke_song%29))
- <a id="b40"></a>[40] Düzen: An earlier version of the track included a scrapped verse that was later repurposed for "Bad Boys". ([kaynak](https://en.wikipedia.org/wiki/Dior_%28Pop_Smoke_song%29))

### CJ - Whoopty (2020)

- Kaynak bulunamadı.

### Tion Wayne & Russ Millions - Body (2021)

- <a id="b41"></a>[41] Ekip: Produced by Gotcha. ([kaynak](https://en.wikipedia.org/wiki/Body_%28Russ_Millions_and_Tion_Wayne_song%29))
- <a id="b42"></a>[42] Ekip: Written by Russ Millions and Tion Wayne; released through Grind Don't Stop and Atlantic Records. ([kaynak](https://en.wikipedia.org/wiki/Body_(Russ_Millions_and_Tion_Wayne_song)))
- <a id="b43"></a>[43] Davul: Built around rapid, clattering UK drill percussion. ([kaynak](https://en.wikipedia.org/wiki/Body_%28Russ_Millions_and_Tion_Wayne_song%29))
- <a id="b44"></a>[44] Tempo: Tempo is 141 BPM (also usable half-time at 71 BPM or double-time at 282 BPM) in 4/4 time (noted for the Body Remix). ([kaynak](https://songbpm.com/@tion-wayne/body---remix-0jAQdD7ngc))
- <a id="b45"></a>[45] Tempo: Time signature is 4 beats per bar (noted for the Body Remix). ([kaynak](https://songbpm.com/@tion-wayne/body---remix-0jAQdD7ngc))
- <a id="b46"></a>[46] Ton: Key is B minor (noted for the Body Remix). ([kaynak](https://songbpm.com/@tion-wayne/body---remix-0jAQdD7ngc))
- <a id="b47"></a>[47] Düzen: Original version runs 3 minutes and 3 seconds and was recorded in 2020. ([kaynak](https://en.wikipedia.org/wiki/Body_(Russ_Millions_and_Tion_Wayne_song)))

### Ice Spice - Munch (Feelin' U) (2022)

- <a id="b29"></a>[29] Düzen: Built in the drill style with a skittish, portentous beat. ([kaynak](https://en.wikipedia.org/wiki/Munch_(Feelin%27_U)))
- <a id="b30"></a>[30] Düzen: Contrasts a skittish, portentous instrumental beat against a calm, unbothered vocal delivery. ([kaynak](https://en.wikipedia.org/wiki/Munch_(Feelin%27_U)))
- <a id="b31"></a>[31] Vokal: Rapid rhyming delivered with a calm, slightly dismissive tone. ([kaynak](https://en.wikipedia.org/wiki/Munch_(Feelin%27_U)))
- <a id="b32"></a>[32] Tempo: Measured at 107.8 BPM (half-time/double-time feel typical of Bronx drill). ([kaynak](https://edjing.com/track/munch-feelin-u-ice-spice/ca5kr2269973))
- <a id="b33"></a>[33] Ton: Analyzed in D# / Eb major (Camelot 5B). ([kaynak](https://edjing.com/track/munch-feelin-u-ice-spice/ca5kr2269973))

### Dave & Central Cee - Sprinter (2023)

- <a id="b23"></a>[23] Enstrüman: Built around chopped-up acoustic guitar parts layered with wordless operatic vocals. ([kaynak](https://en.wikipedia.org/wiki/Sprinter_(song)))
- <a id="b24"></a>[24] Enstrüman: Subtle, guitar-led UK drill instrumental incorporating Latin-influenced melodic styling. ([kaynak](https://en.wikipedia.org/wiki/Sprinter_(song)))
- <a id="b25"></a>[25] Vokal: Lead vocals feature Dave and Central Cee trading laid-back rap verses. ([kaynak](https://en.wikipedia.org/wiki/Sprinter_(song)))
- <a id="b26"></a>[26] Vokal: Wordless vocal texture samples vocals by producer/artist Jim Legxacy. ([kaynak](https://www.nme.com/news/music/watch-central-cee-and-dave-show-off-their-luxurious-lifestyle-in-sprinter-video-3451016))
- <a id="b27"></a>[27] Ekip: Main production led by Jo Caleb and Jonny Leslie with co-production assistance from Dave, Jim Legxacy, TR, and Kyle Evans. ([kaynak](https://www.nme.com/news/music/watch-central-cee-and-dave-show-off-their-luxurious-lifestyle-in-sprinter-video-3451016))

### 41 - Bent (2023)

- Kaynak bulunamadı.

### Cash Cobain & Bay Swag - Fisherrr (2024)

- <a id="b8"></a>[8] Ekip: Produced collaboratively by Cash Cobain, FckBwoy!, and WhoJiggi. ([kaynak](https://en.wikipedia.org/wiki/Fisherrr))
- <a id="b9"></a>[9] Düzen: Cash Cobain felt the beat drop originally arrived too early in the instrumental. ([kaynak](https://en.wikipedia.org/wiki/Fisherrr))
- <a id="b10"></a>[10] Düzen: During recording, Cash Cobain had the pre-drop section looped so he and Bay Swag could rap before the beat dropped. ([kaynak](https://en.wikipedia.org/wiki/Fisherrr))
- <a id="b11"></a>[11] Düzen: The main beat drop enters two minutes into the track. ([kaynak](https://en.wikipedia.org/wiki/Fisherrr))
- <a id="b12"></a>[12] Düzen: The beat drop arrives roughly halfway through the song's runtime. ([kaynak](https://hypebeast.com/2024/2/cash-cobain-and-bay-swag-fisherrr-single-stream))
- <a id="b13"></a>[13] Vokal: Cash Cobain delivers his parts in his signature slurry vocal style. ([kaynak](https://en.wikipedia.org/wiki/Fisherrr))
- <a id="b14"></a>[14] Vokal: The track layers smooth production underneath Cash Cobain's slurry, Slizzy vocal delivery. ([kaynak](https://hypebeast.com/2024/2/cash-cobain-and-bay-swag-fisherrr-single-stream))
- <a id="b15"></a>[15] Vokal: Cash Cobain and Bay Swag trade lines in a back-and-forth vocal performance. ([kaynak](https://en.wikipedia.org/wiki/Fisherrr))
- <a id="b16"></a>[16] Davul: The rhythm has a dreamy yet jerky, slow-building groove characteristic of sexy drill. ([kaynak](https://en.wikipedia.org/wiki/Fisherrr))

### Central Cee featuring 21 Savage - GBP (2025)

- <a id="b17"></a>[17] Ekip: Produced by Liohn, Gino Nano, Pontus Persson, Eight8, Harry Beech, and Jonny Leslie. ([kaynak](https://en.wikipedia.org/wiki/GBP_(song)))
- <a id="b18"></a>[18] Enstrüman: Core instrumentation layers synthesizers, drums, and a vocal sample. ([kaynak](https://en.wikipedia.org/wiki/GBP_(song)))
- <a id="b19"></a>[19] Vokal: A vocal sample is processed with distortion that varies in effect throughout the track. ([kaynak](https://en.wikipedia.org/wiki/GBP_(song)))
- <a id="b20"></a>[20] Düzen: The intro opens with a dialogue snippet from Cam'ron's character in the 2002 film Paid in Full. ([kaynak](https://en.wikipedia.org/wiki/GBP_(song)))
- <a id="b21"></a>[21] Düzen: The two rappers trade short bursts of bars, with Central Cee taking the first 30 seconds and 21 Savage taking the next 15 seconds before passing it back. ([kaynak](https://en.wikipedia.org/wiki/GBP_(song)))
- <a id="b22"></a>[22] Düzen: The beat fuses UK drill and US trap styles. ([kaynak](https://en.wikipedia.org/wiki/GBP_(song)))

### Yapım rehberleri

- <a id="b48"></a>[48] kick: In drill mixing, the kick leads instead of the 808: do not low-cut the kick at all, and sacrifice the low end of the 808 instead. ([kaynak](https://www.soundonsound.com/techniques/inside-track-central-cee-straight-back-it))
- <a id="b49"></a>[49] Vokal: Unlike UK trap, drill vocals are rarely pitch-tuned unless the artist is singing rather than rapping (e.g., tuned on only 2 songs on Central Cee's 23, or sometimes backing vocals). ([kaynak](https://www.soundonsound.com/techniques/inside-track-central-cee-straight-back-it))
- <a id="b50"></a>[50] Vokal: Characteristic drill vocal and track effects include reverse reverb, chop-outs, and stutters to drive energy. ([kaynak](https://www.soundonsound.com/techniques/inside-track-central-cee-straight-back-it))
- <a id="b51"></a>[51] mix_compression: Drill beat stems are typically delivered wet and already clipped, then compressed heavily in the mix alongside EQ and placement. ([kaynak](https://www.soundonsound.com/techniques/inside-track-central-cee-straight-back-it))
- <a id="b52"></a>[52] snare_clap: Reduce the snare one-shot sample length slightly to remove its tail, and program ghost notes in the last bar of the pattern. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/uk-drill/))
- <a id="b53"></a>[53] hats_cymbals: Smooth the hi-hat transient by increasing Fade In, transpose by -13 st, set Spread to 64%, and set Vol<Vel to 79% or higher so velocity edits make rolls bounce. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/uk-drill/))
- <a id="b54"></a>[54] hats_cymbals: Core drill hi-hat rhythm on a 1/16th grid follows a grime pattern of two spaces, two spaces, and one space repeated, with rolls, triplets, or dropped hits added. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/uk-drill/))
- <a id="b55"></a>[55] percussion: Layer the main hi-hat with a secondary percussion one-shot panned 20L, transposed -2 st, with Vol<Vel set to 49%. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/uk-drill/))
- <a id="b56"></a>[56] hats_cymbals: Set the open hi-hat trigger mode to GATE so MIDI note length controls sample duration, cutting off the first hit while letting the second play out. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/uk-drill/))
- <a id="b57"></a>[57] kick: At 144 BPM (0% swing), keep the kick pattern simple with velocities at maximum for knock and sampler release around 3 seconds. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/make-uk-drill-in-the-style-of-dutchavelli-or-m24/))
- <a id="b58"></a>[58] percussion: For a reverb-tailed snare/percussion layer, set sampler Release to 1.53 s to preserve the tail end of the one-shot. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/make-uk-drill-in-the-style-of-dutchavelli-or-m24/))
- <a id="b59"></a>[59] hats_cymbals: Increase Simpler's Vel>Vol from its 35% default up to 100% on hi-hat rolls to maximize velocity-driven rhythmic bounce. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/make-uk-drill-in-the-style-of-dutchavelli-or-m24/))
- <a id="b60"></a>[60] hats_cymbals: For a secondary closed hi-hat layer, set Attack to 0.18 ms to soften the edge, pan 17L, set Vel>Vol to 100%, lower channel volume to -9.0 dB, and automate panning. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/make-uk-drill-in-the-style-of-dutchavelli-or-m24/))
- <a id="b61"></a>[61] percussion: Add ear-candy percussion such as a triangle (first hit +1 octave, second -1 octave), a tom with 640 ms release, and an open hi-hat, then group all drums through a default Drum Buss. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/make-uk-drill-in-the-style-of-dutchavelli-or-m24/))
- <a id="b62"></a>[62] harmony_instrument: Process drill pad/organ layers with Cableguys Half-time (default), sidechain to the kick drum, high-pass roll off the low end, boost slightly around 160 Hz, and duplicate an octave down. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/make-uk-drill-in-the-style-of-dutchavelli-or-m24/))
- <a id="b63"></a>[63] harmony_instrument: Layer a dark piano tuned +12 semitones (with a duplicate at 0), process with Half-time, sidechain-compress to the hi-hats, add Beat Repeat ('Airpusher') and Auto Pan, and group instruments with EQ Eight, Auto Filter (8-bar sweep), and Glue Compressor. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/make-uk-drill-in-the-style-of-dutchavelli-or-m24/))
- <a id="b64"></a>[64] Bas: Shape the 808 sampler envelope with ~130 ms attack, 1.00 ms decay, 13.7 ms release, and -7.43 dB sampler volume (channel at -11.2 dB), tuned to key (-1 st, -11 ct) with Note Expression pitch glides and automated EQ/reverb. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/make-uk-drill-in-the-style-of-dutchavelli-or-m24/))
- <a id="b65"></a>[65] mix_loudness: Master bus chain uses Drum Buss followed by an EQ and a Limiter, with a slight overall volume drop to leave space for vocals. ([kaynak](https://www.attackmagazine.com/technique/beat-dissected/make-uk-drill-in-the-style-of-dutchavelli-or-m24/))
- <a id="b66"></a>[66] groove_swing: Drill tempos typically sit in the 130-140 BPM range with a halftime feel, wonky snare/clap patterns, sparser hi-hats than trap, and sliding 808 basslines. ([kaynak](https://www.musicradar.com/news/the-beginners-guide-to-drill))
- <a id="b67"></a>[67] groove_swing: Drill can also be programmed in half-time at 70 BPM (equivalent to 140 BPM). ([kaynak](https://musictech.com/tutorials/how-to-sound-like-digga-d/)) ⚠ sayı sayfada bulunamadı
- <a id="b68"></a>[68] hats_cymbals: On a 1/32nd-note grid at 70 BPM, draw three closed hi-hats per beat leaving two intervals between hits, double up the final hat in the bar for a fill, and accent the first hat of each beat. ([kaynak](https://musictech.com/tutorials/how-to-sound-like-digga-d/))
- <a id="b69"></a>[69] kick: Program a 4-bar varying kick pattern: beat 1, the offbeat of beat 3, and beat 4, adding a 16th-note pickup before the second kick in bar 2 and a final offbeat kick in bar 4. ([kaynak](https://musictech.com/tutorials/how-to-sound-like-digga-d/))
- <a id="b70"></a>[70] snare_clap: At 70 BPM, place snares on beat 2 and the last 16th note of each bar, plus an off-kilter snare 1/32nd note before the offbeat on bars 2 and 4. ([kaynak](https://musictech.com/tutorials/how-to-sound-like-digga-d/))
- <a id="b71"></a>[71] Bas: Use a distorted sub sample with sampler glide (portamento) enabled at 60 ms glide time and loop points snapped to zero crossings for continuous sliding runs. ([kaynak](https://musictech.com/tutorials/how-to-sound-like-digga-d/))
- <a id="b72"></a>[72] Bas: To prevent kick/808 masking when both hit together, raise the 808 amp envelope attack to ~25 ms and EQ-roll off lows at 50 Hz and highs at ~3 kHz. ([kaynak](https://musictech.com/tutorials/how-to-sound-like-digga-d/)) ⚠ sayı sayfada bulunamadı
- <a id="b73"></a>[73] harmony_instrument: For a washed-out drill piano, add 15ips tape noise, wow/flutter, tube distortion, reverb decay at 50% with high focus ~2 kHz, and bandpass 400 Hz to 4 kHz (plus -3 dB level trim) to sit behind vocals. ([kaynak](https://musictech.com/tutorials/how-to-sound-like-digga-d/))
- <a id="b74"></a>[74] Düzen: Punctuate 16-bar drill sections with a 4-bar piano intro, drop-bar mutes leaving only the 2nd and 3rd kicks, beat-1 dropouts on the second 8 bars, reversed snares at the end of bar 16, and a 1-bar kick high-pass filter edit. ([kaynak](https://musictech.com/tutorials/how-to-sound-like-digga-d/)) ⚠ sayı sayfada bulunamadı
- <a id="b75"></a>[75] mix_eq: Saturate clean snares with Tube-mode distortion (+9 dB input, max drive, character 6, -5 dB output) and apply a +3 dB low-shelf EQ boost at 200 Hz on the drum group. ([kaynak](https://musictech.com/tutorials/how-to-sound-like-digga-d/))
- <a id="b76"></a>[76] harmony_instrument: Drill chord progressions are almost always in a minor key and rarely exceed four chords (commonly 1 to 4 chords, e.g., Cm-Ab, Ebm-Abm, or static Cm with inversions/extensions). ([kaynak](https://blog.landr.com/drill-chords/))
- <a id="b77"></a>[77] harmony_instrument: Diminished chords (stacked minor thirds) and semitone root movements (e.g., Gm-Ab or Ebm-Ddim-Fdim-Ebm) create dark tension and heavy 808 root motion. ([kaynak](https://blog.landr.com/drill-chords/))
- <a id="b78"></a>[78] Bas: 808 sub weight sits primarily in the 30-60 Hz range, while 200-500 Hz projects upper harmonics and melodic presence on small speakers. ([kaynak](https://www.waves.com/808-mixing-tips))
- <a id="b79"></a>[79] mix_eq: High-pass filter sub-sonic rumble below 20-25 Hz for headroom, and carve a sidechained dynamic EQ dip in the 808 at the kick's fundamental (60-100 Hz). ([kaynak](https://www.waves.com/808-mixing-tips))
- <a id="b80"></a>[80] mix_compression: Compress 808s around a 4:1 ratio for consistent note-to-note sustain, sidechain-compress the 808 to the kick, and use a high-pass filter in the mix-bus compressor sidechain so 808s do not collapse the mix. ([kaynak](https://www.waves.com/808-mixing-tips))
- <a id="b81"></a>[81] mix_space: Keep all bass frequencies below ~120 Hz in mono to prevent phase cancellation on club systems, while optionally keeping mid and high 808 harmonics in stereo. ([kaynak](https://www.waves.com/808-mixing-tips))
- <a id="b82"></a>[82] mix_loudness: Level the 808 just below the peaks of the kick drum, and use a multiband mastering limiter prioritizing the low-frequency band so the sub is not crushed at commercial loudness. ([kaynak](https://www.waves.com/808-mixing-tips))
- <a id="b83"></a>[83] groove_swing: Jersey Drill tempos range between 140 and 160 BPM (130 BPM minimum), fusing Jersey Club's fast syncopated rhythms with NY Drill's dark 808s. ([kaynak](https://blog.soundtrap.com/what-is-jersey-drill/))
- <a id="b84"></a>[84] snare_clap: In Jersey Drill, layer multiple hi-hat samples using triplet patterns and add additional claps or snares on off-beats for rhythmic dynamism. ([kaynak](https://blog.soundtrap.com/what-is-jersey-drill/))
- <a id="b85"></a>[85] percussion: Jersey Drill uses vocal chops, aggressive/distorted synths or minor-scale pianos (Natural, Harmonic, or Melodic minor), and characteristic Jersey Club samples like bed squeaks, gun effects, risers, and downlifters. ([kaynak](https://blog.soundtrap.com/what-is-jersey-drill/))

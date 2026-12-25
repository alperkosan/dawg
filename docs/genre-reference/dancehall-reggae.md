# dancehall-reggae
_dancehall, reggae and dub_

Reggae ve dub, 60-90 BPM aralığındaki one-drop, rockers veya steppers davul kalıpları, offbeat gitar/piyano skank'i, org bubble'ı ve derin, geride oturan basıyla nefes alan bir yapıya sahiptir. Dancehall ise 90-100 BPM civarındaki noktalı ritim kalıpları, klavye/programlama odaklı prodüksiyonu ve zaman zaman Ortadoğu ile 90'lar bashment etkilerini birleştiren enerjik dans yapısıyla öne çıkar.

**Tempo:** Reggae 60-90 BPM (ortalama ~75 BPM; double-time 156-162 BPM), dancehall çoğunlukla 90-100 BPM (double-time 180-196 BPM) aralığındadır; remiks ve dub örneklerinde 125 BPM (half-time 63 BPM) ile 140 BPM de görülür.
**Kaynakların boş bıraktığı:** Modern dancehall prodüksiyonlarında kullanılan spesifik synth/808 bas tasarımları, perküsyon enstrümanları ve Ortadoğu ile 90'lar bashment etkilerinde seçilen yerel enstrümanlar eldeki verilerde detaylandırılmamıştır.

## Davul sesleri

| Ses | Ağırlık | Nasıl | DAWG | Kaynak |
|---|---|---|---|---|
| kick_acoustic | belirleyici | One-drop'ta 1. vuruşta çalmaz ve 3. vuruşta snare/sidestick ile birleşir; rockers'ta 1 ve 3'te, steppers'ta dört vuruşta birden vurur; dancehall'da 1. ve 3. vuruşların 1. ve 4. onaltılıklarına yerleşir. 70 Hz'de +4 dB peak boost ve 200 Hz'de 8 dB high-shelf kesim ile click azaltılarak ağırlık verilir. | zayıf: Live_Kick, Live_Kick_Soft | [4](#b4) [68](#b68) [81](#b81) [93](#b93) [96](#b96) |
| snare_acoustic | belirleyici | One-drop'ta 3. vuruşta kick ile birlikte gelir, dancehall'da son sekizlikte veya four-on-the-floor kick üstünde tüm noktalı kalıbı çalar; reggae'de grid'den birkaç ms geride tutulur. 1 kHz'de +10 dB boost, Pocket Limiter veya Smack Attack -> dbx 160 zinciriyle punch kazanır; 140 BPM dub'da %50 mix'li ve modülasyonlu 501 Spring reverb alır. | zayıf: Live_Snare, Ghost | [82](#b82) [88](#b88) [93](#b93) [96](#b96) [97](#b97) [101](#b101) |
| hat_acoustic | belirleyici | One-drop'ta 1. vuruşu atlayıp shuffle ritimle çalar ve ölçüden birkaç ms önde tutulur. Overhead'lerle all-pass phase hizalaması sonrası 14 kHz bölgesinde parlatılır; 8'lik kapalı hi-hat'lerde paralel Eurorack reverb ve 303 ms (%35 feedback, +7 dB, Wow) teyp delay kullanılır. | zayıf: Live_Hat, Soft, Half, Pedal | [83](#b83) [90](#b90) [94](#b94) [101](#b101) |
| cross_stick | yaygın | One-drop ritminde 3. vuruşta kick ile birlikte sidestick olarak çalınır; ahşap tınıyı öne çıkarmak için 1 kHz'de +10 dB peak boost ve sivri transient'leri yumuşatmak için Pocket Limiter uygulanır. | zayıf: Live_Cross_Stick | [82](#b82) [93](#b93) |
| open_hat | yaygın | One-drop hi-hat düzeninde her ölçünün son sekizlik notasında çalınarak bir sonraki ölçüye geçişi bağlar. | zayıf: Live_Open_Hat, Trap_Open_Hat | [94](#b94) |
| rimshot | bir kez | Dub miksinde 7/32 Beats, %100 Regen, %25 civarı Diffuse, Gallop ritmik modu, high-dampening ve tam genişlikte hybrid delay/reverb ile derinleştirilir. | zayıf: Live_Snare_Rimshot, rim.wav | [89](#b89) |
| crash | bir kez | 2/16T (üçleme onaltılık) zamanlı, %85 feedback'li ve Wow modülasyonlu lo-fi tek kafalı teyp delay ile işlenir ve kritik anlarda self-oscillation'a girecek şekilde otomasyonlanır. | zayıf: Live_Crash | [91](#b91) |
| fill_roll | bir kez | One-drop davul düzenlemelerinde üçleme (triplet) geçişler maksimum velocity ve edge artikülasyonu ile çalınır. | yok | [94](#b94) |

## Enstrümanlar

| Ses | Ağırlık | Nasıl | DAWG | Kaynak |
|---|---|---|---|---|
| electric_bass | belirleyici | Davulla birlikte kök dub prodüksiyonunun temelini oluşturur; vuruşun gerisinde oturur ve 3. vuruşu kick ile paylaşır. 60 Hz low-shelf'te -2 dB kesim, 150 Hz (+1 dB) ve 830 Hz'de (+2 dB) boost, ~300 Hz temizliği, 1 kHz üstü roll-off, çok aşamalı vintage doygunluk, ~6 dB LA2A sıkıştırma ve 200 Hz civarı filtreli Chorus-60 ile işlenir. | yok | [79](#b79) [80](#b80) [100](#b100) [103](#b103) |
| clean_electric_guitar | belirleyici | Offbeat skank akorları piston gibi itip çekerek 150 ms altında ve kuru tutulur; 200 Hz altı kesilir ve ritim gitarda 3.7 kHz'de 12 dB high-shelf kesimi yapılır. Solo gitar ise 6.3 kHz low-pass, 3 kHz'de -4.5 dB kesim, 4 dB sıkıştırma ve uzak reverb ile ana vokalin arkasında konumlanır. | zayıf: Muted Guitar (synth) | [26](#b26) [69](#b69) [84](#b84) [85](#b85) [102](#b102) |
| organ | belirleyici | Ritmik algıyı kaydıran double-time shuffle 'bubble' veya düz 8'lik/16'lık kalıplarla gitarın karşı pan'ında çalınır. Bası maskelememesi için stab'lere 150 Hz civarı high-pass ve low-mid shelf kesimi uygulanır. | zayıf: Gospel Organ (synth) | [70](#b70) [84](#b84) [102](#b102) |
| grand_piano | yaygın | Gitarla birlikte veya tek başına offbeat skank chop'larını çalarak diğer enstrümanlara karşı itip çeken bir ritmik piston görevi görür. | iyi: Grand Piano | [69](#b69) |
| warm_poly_synth | yaygın | Modern dancehall ve yeniden düzenlemelerde klavye programlaması veya nefes alan synth dokuları olarak armonik zemini doldurur. | iyi: Neon Poly | [26](#b26) [33](#b33) [43](#b43) |
| sampled_loop | yaygın | Klasik reggae parçalarından alınan sample'lar (ör. 1978 tarihli 'Crisis') veya standart upstroke gitar yerine yerleştirilen yoğun sıkıştırılmış gitar sample'ları olarak kullanılır. | yok | [26](#b26) [64](#b64) |

## Ritim hissi

- Reggae ritmi one-drop (1'de kick yok, 3'te kick ve snare/sidestick birlikte), rockers (1 ve 3'te kick) ve steppers (her dört vuruşta kick) kalıplarına dayanır; hi-hat 1. vuruşu atlayıp shuffle çalar ve ölçü sonu sekizliğinde open hat ile bağlanır. [4](#b4) [68](#b68) [93](#b93) [94](#b94)
- Dancehall davul programlaması (ör. 95 BPM) iki noktalı sekizlik ve bir normal sekizlikten oluşan tekrarlı kalıp üstüne kurulur; kick 1. ve 3. vuruşların 1. ve 4. onaltılıklarına, snare son sekizliğe (veya four-on-the-floor kick üstünde tüm noktalı kalıba) yerleşir. [95](#b95) [96](#b96)
- Reggae temposu katı grid quantize olmadan insani zamanlamayla çalınır: bas ve snare vuruşun birkaç ms gerisinde, hi-hat ise birkaç ms önünde tutulur. [101](#b101) [103](#b103)
- Piyano/gitar offbeat chop'u karşılıklı itip çeken bir piston gibi işlerken, org 'bubble' kalıbı double-time shuffle veya düz 8'lik/16'lıklarla gitarın karşı pan'ında ritmik algıyı kaydırır. [69](#b69) [70](#b70) [102](#b102)
- Dub düzenlemeleri 8 veya 16 ölçülük döngüleri çevirip vuruştan hemen önce kanal mute'larını açıp kapatarak canlı biçimde şekillendirilir; köklerde davul ve bas temeli üstüne armonik öğeler mikste seyreltilip geri getirilir. [75](#b75) [100](#b100)

## Miks

- Kick 70 Hz'de +4 dB boost ve 200 Hz'de 8 dB high-shelf kesim alır; snare rim 1 kHz'de +10 dB boost ve Pocket Limiter (veya Smack Attack -> dbx 160) ile şekillendirilir. [81](#b81) [82](#b82) [97](#b97)
- Bas 60 Hz'de -2 dB low-shelf, 150 Hz'de +1 dB, 830 Hz'de +2 dB, ~300 Hz temizliği ve 1 kHz üstü roll-off ile EQ'lanır; vintage doygunluk, ~6 dB LA2A sıkıştırma ve 200 Hz civarı filtreli Chorus-60 ile derin stereo genişlik verilir. [79](#b79) [80](#b80) [103](#b103)
- Offbeat gitar skank'i 150 ms altında kuru tutulup 200 Hz altı kesilir; ritim gitarda 3.7 kHz'de 12 dB high-shelf kesim, solo gitarda 6.3 kHz low-pass ve 3 kHz'de -4.5 dB kesim, org stab'lerinde 150 Hz high-pass uygulanır. [84](#b84) [85](#b85) [102](#b102)
- Ana vokal 50 Hz high-pass, 190 Hz'de 4 dB low-shelf kesim, 4.5 kHz'de 3 dB nazallik kesimi ve 10 kHz'de ~2 dB boost alır; ~6 dB LA2A sıkıştırma ardından 2-3 dB Model 670 limiting ve 4.2 kHz / 6.3 kHz otomatik EQ kullanılır. [77](#b77) [78](#b78)
- Dört aux'lu dub kurulumunda (mono spring reverb, stereo dijital reverb, feedback'li delay, reverb/delay'e giden phaser) dijital fazlanma ve distortion'ı önlemek için dönüş kanalına tiz kesen EQ/filtre ile limiter konur; delay dönüşleri reverb, phaser veya 'skattering' eşiğindeki noise gate'e zincirlenir. [72](#b72) [73](#b73) [74](#b74) [98](#b98)
- Uzamsal dokuda mono RE201 spring reverb Cooper Time Cube L/R gecikmeyle pseudo-stereo yapılır ve vokallerde high-pass'li EMT140 plate kullanılır; snare'de %50 mix 501 Spring, rimshot'ta 7/32 Beats/%100 Regen Gallop delay, hi-hat'te 303 ms/%35 feedback teyp delay ve crash'te 2/16T/%85 feedback self-oscillation delay uygulanır. [87](#b87) [88](#b88) [89](#b89) [90](#b90) [91](#b91)
- Davul bus paralel doygunluğunda %100 wet aux send üzerinden bası artırılıp tizi azaltılmış 501 teyp doygunluğu kullanılır; düzenleme boyunca süpüren filtreler ve stereo 'tapebombing' efektleri uygulanır. [27](#b27) [92](#b92)
- Master bus'ta ~3 dB gain reduction (4:1, 30 ms attack, 400 ms release) glue compression, Pultec tarzı iki +6 dB boost (2.1 kHz Q=0.38 ve 5.5 kHz Q=0.25) ve Kramer Tape -> Puigchild -> Manny Marroquin EQ -> TG Mastering Chain mid-side EQ zinciri kullanılır; ağır basların nefes alması için -14 LUFS integrated civarında hafif mastering yapılır. [76](#b76) [86](#b86) [99](#b99) [104](#b104)

## Parçalar ve kaynaklı bilgiler

### Vybz Kartel - Fever (2016)

- <a id="b55"></a>[55] Ekip: Produced by Linton "TJ" White at TJ Records. ([kaynak](https://www.dancehallmag.com/2026/10/26/style/the-best-dancehall-songs-of-2016.html))
- <a id="b56"></a>[56] Vokal: Chorus is partly delivered in a dialect called Jamaican Gypsy. ([kaynak](https://www.dancehallmag.com/2026/10/26/style/the-best-dancehall-songs-of-2016.html))
- <a id="b57"></a>[57] Düzen: Slow, sticky, hypnotic groove designed as a waistline workout dancehall tune. ([kaynak](https://www.dancehallmag.com/2026/10/26/style/the-best-dancehall-songs-of-2016.html))
- <a id="b58"></a>[58] Tempo: Tempo is 98 BPM and can also be mixed double-time at 196 BPM. ([kaynak](https://songbpm.com/@vybz-kartel/fever))
- <a id="b59"></a>[59] Düzen: 4/4 time signature (4 beats per bar) with a 3:25 duration on Spotify. ([kaynak](https://songbpm.com/@vybz-kartel/fever))
- <a id="b60"></a>[60] Ton: Listed by SongBPM/Spotify as G major (high energy, very danceable). ([kaynak](https://songbpm.com/@vybz-kartel/fever))
- <a id="b61"></a>[61] Ton: Analyzed by MWM Audio (edjing Mix) as 98 BPM in B minor (Camelot 10A). ([kaynak](https://edjing.com/track/fever-vybz-kartel/jma271600737))

### Chronixx - Skankin' Sweet (2017)

- <a id="b1"></a>[1] Ekip: Produced by the French production duo Bost & Bim. ([kaynak](https://www.dancehallmag.com/2026/10/03/style/the-meaning-behind-chronixxs-skankin-sweet-lyrics-and-story-explained.html))
- <a id="b2"></a>[2] Ekip: Mixed by James "Bonzai" Caruso. ([kaynak](https://www.dancehallmag.com/2026/10/03/style/the-meaning-behind-chronixxs-skankin-sweet-lyrics-and-story-explained.html))
- <a id="b3"></a>[3] Ekip: Written by Jamar Rolando McNaughton (Chronixx), Jeremie Michael Dessus, and Matthieu Philip Bost. ([kaynak](https://www.dancehallmag.com/2026/10/03/style/the-meaning-behind-chronixxs-skankin-sweet-lyrics-and-story-explained.html))
- <a id="b4"></a>[4] Davul: Built on a richly textured one-drop reggae drum groove. ([kaynak](https://www.dancehallmag.com/2026/10/03/style/the-meaning-behind-chronixxs-skankin-sweet-lyrics-and-story-explained.html))
- <a id="b5"></a>[5] Vokal: Lead vocal delivery is supple and arcs into a guttural cry. ([kaynak](https://www.dancehallmag.com/2026/10/03/style/the-meaning-behind-chronixxs-skankin-sweet-lyrics-and-story-explained.html))
- <a id="b6"></a>[6] Düzen: Opens with an introductory chant before moving into the verses, chorus, and bridge. ([kaynak](https://www.dancehallmag.com/2026/10/03/style/the-meaning-behind-chronixxs-skankin-sweet-lyrics-and-story-explained.html))
- <a id="b7"></a>[7] Düzen: Track duration is 4 minutes and 12 seconds. ([kaynak](https://songbpm.com/@chronixx/skankin-sweet))
- <a id="b8"></a>[8] Tempo: Mid-tempo reggae groove. ([kaynak](https://www.dancehallmag.com/2026/10/03/style/the-meaning-behind-chronixxs-skankin-sweet-lyrics-and-story-explained.html))
- <a id="b9"></a>[9] Tempo: Tempo is 78 BPM (or 156 BPM double-time) in 4/4 time. ([kaynak](https://songbpm.com/@chronixx/skankin-sweet))
- <a id="b10"></a>[10] Düzen: Time signature is 4 beats per bar. ([kaynak](https://songbpm.com/@chronixx/skankin-sweet))
- <a id="b11"></a>[11] Ton: Key is C major. ([kaynak](https://songbpm.com/@chronixx/skankin-sweet))

### Koffee - Toast (2018)

- <a id="b15"></a>[15] Enstrüman: Izy Beats created the beat in his home setup using Pro Tools and low-budget Sam Ash equipment. ([kaynak](https://www.dancehallmag.com/2021/01/03/news/izy-beats-dre-day-reveal-they-produced-mixed-koffees-hit-toast-in-their-tiny-home-studios.html))
- <a id="b16"></a>[16] Ekip: Izy Beats produced the beat in a tiny home studio rather than a large commercial studio. ([kaynak](https://www.dancehallmag.com/2021/01/03/news/izy-beats-dre-day-reveal-they-produced-mixed-koffees-hit-toast-in-their-tiny-home-studios.html))
- <a id="b17"></a>[17] Ekip: The beat was originally intended for another artist until Izy Beats' manager accidentally emailed it to Walshy Fire, who sent the finished song back. ([kaynak](https://www.dancehallmag.com/2021/01/03/news/izy-beats-dre-day-reveal-they-produced-mixed-koffees-hit-toast-in-their-tiny-home-studios.html))
- <a id="b18"></a>[18] Miks: Dre Day mixed Toast alongside three other songs on Koffee's Rapture EP. ([kaynak](https://www.dancehallmag.com/2021/01/03/news/izy-beats-dre-day-reveal-they-produced-mixed-koffees-hit-toast-in-their-tiny-home-studios.html))
- <a id="b19"></a>[19] Miks: Dre Day mixed in a small home room in Jamaica with two speaker boxes and his own gear, preferring the natural sound of the room. ([kaynak](https://www.dancehallmag.com/2021/01/03/news/izy-beats-dre-day-reveal-they-produced-mixed-koffees-hit-toast-in-their-tiny-home-studios.html))
- <a id="b20"></a>[20] Ekip: Izy Beats and Major Lazer's Walshy Fire are credited as producers on the 2018 release. ([kaynak](https://www.largeup.com/2019/12/31/the-30-most-essential-dancehall-tunes-of-the-2010s/))
- <a id="b21"></a>[21] Düzen: Released November 15, 2018 as Track 2 on Rapture with a duration of 3:11. ([kaynak](https://edjing.com/track/toast-original-koffee/gbarl1801611))
- <a id="b22"></a>[22] Tempo: The track has a tempo of 100 BPM. ([kaynak](https://edjing.com/track/toast-original-koffee/gbarl1801611))
- <a id="b23"></a>[23] Ton: The track is in A♯ / B♭ minor (Camelot 3A). ([kaynak](https://edjing.com/track/toast-original-koffee/gbarl1801611))

### Lee "Scratch" Perry - Here Come the Warm Dreads (2019)

- <a id="b24"></a>[24] Düzen: The track is a Brian Eno rework of Lee 'Scratch' Perry's 'Makumba Rock' from the album Rainford. ([kaynak](https://snackmag.co.uk/lee-scratch-perry-heavy-rain-track-by-track))
- <a id="b25"></a>[25] Düzen: Despite the title, it is not a dub remix of Brian Eno's 1974 track 'Here Come The Warm Jets'. ([kaynak](https://stereogum.com/2061674/lee-scratch-perry-brian-eno-here-come-the-warm-dreads/music))
- <a id="b26"></a>[26] Enstrüman: In place of standard off-beat reggae upstroke guitar chops, Eno and Sherwood inserted compressed, squashed guitar samples and breathing synthesizers. ([kaynak](https://snackmag.co.uk/lee-scratch-perry-heavy-rain-track-by-track))
- <a id="b27"></a>[27] Miks: The mix applies sweeping filters, reverb, and stereo swoops ('tapebombing') across the arrangement. ([kaynak](https://snackmag.co.uk/lee-scratch-perry-heavy-rain-track-by-track))
- <a id="b28"></a>[28] Ekip: Adrian Sherwood handled the mixing desk for both Rainford and Heavy Rain. ([kaynak](https://snackmag.co.uk/lee-scratch-perry-heavy-rain-track-by-track))

### Popcaan - Twist & Turn (2020)

- <a id="b33"></a>[33] Enstrüman: Paul "Nineteen85" Jefferies handled keyboards and programming for the track. ([kaynak](https://en.wikipedia.org/wiki/Fixtape))
- <a id="b34"></a>[34] Düzen: Noah "40" Shebib is credited as an additional arranger on the track. ([kaynak](https://en.wikipedia.org/wiki/Fixtape))
- <a id="b35"></a>[35] Vokal: Noah "40" Shebib served as vocal producer for Popcaan, Drake, and PartyNextDoor. ([kaynak](https://en.wikipedia.org/wiki/Fixtape))
- <a id="b36"></a>[36] Miks: Noah "40" Shebib mixed the track. ([kaynak](https://en.wikipedia.org/wiki/Fixtape))
- <a id="b37"></a>[37] Ekip: Prep Bijan handled recording on the track. ([kaynak](https://en.wikipedia.org/wiki/Fixtape))
- <a id="b38"></a>[38] Ekip: Noel Cadastre is credited with recording on the track. ([kaynak](https://en.wikipedia.org/wiki/Fixtape))
- <a id="b39"></a>[39] Ekip: Waldane "Dane Ray" Hampton is credited with recording on the track. ([kaynak](https://en.wikipedia.org/wiki/Fixtape))
- <a id="b40"></a>[40] Miks: Chris Athens mastered the track (with Dave Huffman as assistant mastering engineer). ([kaynak](https://en.wikipedia.org/wiki/Fixtape))

### Spice - Go Down Deh (2021)

- <a id="b46"></a>[46] Ekip: Costi Ionita produced the instrumental for the track. ([kaynak](https://www.dancehallmag.com/2021/04/30/music/spice-shaggy-and-sean-paul-unleash-epic-summer-scorcher-go-down-deh.html))
- <a id="b47"></a>[47] Enstrüman: The instrumental blends Middle Eastern and 90s dancehall sonic influences while retaining a bashment sound. ([kaynak](https://www.dancehallmag.com/2021/04/30/music/spice-shaggy-and-sean-paul-unleash-epic-summer-scorcher-go-down-deh.html))
- <a id="b48"></a>[48] Düzen: The beat was already finished with Shaggy's vocal on it before Spice joined the track. ([kaynak](https://www.dancehallmag.com/2021/04/30/music/spice-shaggy-and-sean-paul-unleash-epic-summer-scorcher-go-down-deh.html))
- <a id="b49"></a>[49] Vokal: Sean Paul recorded his vocal for the track on the same day he first heard it. ([kaynak](https://www.dancehallmag.com/2021/04/30/music/spice-shaggy-and-sean-paul-unleash-epic-summer-scorcher-go-down-deh.html))
- <a id="b50"></a>[50] Vokal: Shaggy performs his verse with a teasing growl reminiscent of his 'Boombastic' vocal style. ([kaynak](https://www.dancehallmag.com/2021/04/30/music/spice-shaggy-and-sean-paul-unleash-epic-summer-scorcher-go-down-deh.html))
- <a id="b51"></a>[51] Vokal: Spice and Shaggy double up on the chorus as a rhythmic, chant-like hook. ([kaynak](https://www.dancehallmag.com/2021/04/30/music/spice-shaggy-and-sean-paul-unleash-epic-summer-scorcher-go-down-deh.html))
- <a id="b52"></a>[52] Ekip: Released as the second single from Spice's debut VP Records LP 'TEN', executive produced by Shaggy. ([kaynak](https://www.dancehallmag.com/2021/04/30/music/spice-shaggy-and-sean-paul-unleash-epic-summer-scorcher-go-down-deh.html))
- <a id="b53"></a>[53] Tempo: The track runs at 90 BPM, or 180 BPM in double time. ([kaynak](https://edjing.com/track/go-down-deh-feat-shaggy-and-sean-paul-spice/usvpr2100046))
- <a id="b54"></a>[54] Ton: The track is in G minor (Camelot 6A). ([kaynak](https://edjing.com/track/go-down-deh-feat-shaggy-and-sean-paul-spice/usvpr2100046))

### Kabaka Pyramid - Red Gold and Green (2022)

- <a id="b12"></a>[12] Tempo: Tempo is 81 BPM (162 BPM double-time). ([kaynak](https://songbpm.com/@kabaka-pyramid/red-gold-and-green-IvnfLUw5T6))
- <a id="b13"></a>[13] Ton: The track is in B major. ([kaynak](https://songbpm.com/@kabaka-pyramid/red-gold-and-green-IvnfLUw5T6))
- <a id="b14"></a>[14] Düzen: Runs 3 minutes 49 seconds in 4/4 time (4 beats per bar). ([kaynak](https://songbpm.com/@kabaka-pyramid/red-gold-and-green-IvnfLUw5T6))

### YG Marley - Praise Jah in the Moonlight (2023)

- <a id="b62"></a>[62] Ekip: Co-written by YG Marley (Joshua Marley) and his mother Lauryn Hill. ([kaynak](https://en.wikipedia.org/wiki/Praise_Jah_in_the_Moonlight))
- <a id="b63"></a>[63] Ekip: Produced by YG Marley and Lauryn Hill alongside Johnny G. ([kaynak](https://en.wikipedia.org/wiki/Praise_Jah_in_the_Moonlight))
- <a id="b64"></a>[64] Enstrüman: Samples Bob Marley and the Wailers' 1978 track "Crisis". ([kaynak](https://en.wikipedia.org/wiki/Praise_Jah_in_the_Moonlight))
- <a id="b65"></a>[65] Tempo: Tempo is listed at 125 BPM (half-time 63 BPM) on the Remix page. ([kaynak](https://songbpm.com/@yg-marley/praise-jah-in-the-moonlight-remix-pd0mc))
- <a id="b66"></a>[66] Ton: Key is listed as F#/Gb minor on the Remix page. ([kaynak](https://songbpm.com/@yg-marley/praise-jah-in-the-moonlight-remix-pd0mc))
- <a id="b67"></a>[67] Düzen: Time signature is 4/4 (4 beats per bar), listed on the Remix page. ([kaynak](https://songbpm.com/@yg-marley/praise-jah-in-the-moonlight-remix-pd0mc))

### Shenseea - Hit & Run (2024)

- <a id="b41"></a>[41] Tempo: The track runs at 95 BPM. ([kaynak](https://edjing.com/track/hit-run-shenseea/usum72400729))
- <a id="b42"></a>[42] Ton: The track is in F major (Camelot 7B). ([kaynak](https://edjing.com/track/hit-run-shenseea/usum72400729))
- <a id="b43"></a>[43] Enstrüman: Di Genius played keyboards and handled programming on track 2. ([kaynak](https://en.wikipedia.org/wiki/Never_Gets_Late_Here))
- <a id="b44"></a>[44] Miks: Di Genius handled both engineering and mastering for track 2. ([kaynak](https://en.wikipedia.org/wiki/Never_Gets_Late_Here))
- <a id="b45"></a>[45] Vokal: Masicka contributes featured vocals alongside Shenseea and Di Genius on track 2. ([kaynak](https://en.wikipedia.org/wiki/Never_Gets_Late_Here))

### Masicka - Slip & Slide (2026)

- <a id="b29"></a>[29] Ekip: Produced by Di Genius Production (copyright 2026 Di Genius Production). ([kaynak](https://riddimsworld.com/singles/masicka-slip-slide/))
- <a id="b30"></a>[30] Tempo: Tempo is 100 BPM. ([kaynak](https://riddimsworld.com/singles/masicka-slip-slide/))
- <a id="b31"></a>[31] Ton: Key is F# major (Camelot 2B). ([kaynak](https://riddimsworld.com/singles/masicka-slip-slide/))
- <a id="b32"></a>[32] Düzen: Modern Dancehall single with a 2:19 runtime. ([kaynak](https://riddimsworld.com/singles/masicka-slip-slide/))

### Yapım rehberleri

- <a id="b68"></a>[68] groove_swing: Reggae rhythm tracks are built on two fundamental drum patterns: Rockers ('one drop') and Steppers. ([kaynak](https://www.soundonsound.com/techniques/dub-mixing))
- <a id="b69"></a>[69] harmony_instrument: The offbeat chop is played by piano and/or guitar, acting like a piston pushing and pulling against other instruments. ([kaynak](https://www.soundonsound.com/techniques/dub-mixing))
- <a id="b70"></a>[70] harmony_instrument: Keyboard players perform a double-time shuffled organ pattern called the 'bubble' to shift the rhythmic perception. ([kaynak](https://www.soundonsound.com/techniques/dub-mixing))
- <a id="b71"></a>[71] mix_space: For a dub delay feedback loop, set aux delay time to about 0.7 seconds (developing in triplets) with feedback for 4-5 repeats, returning to a full channel with its own aux send. ([kaynak](https://www.soundonsound.com/techniques/dub-mixing)) ⚠ sayı sayfada bulunamadı
- <a id="b72"></a>[72] mix_eq: In digital dub feedback loops, insert an EQ or filter on the effect return channel to cut high frequencies and prevent digital phasing. ([kaynak](https://www.soundonsound.com/techniques/dub-mixing))
- <a id="b73"></a>[73] mix_compression: Insert a limiter on the delay return channel in digital setups to prevent echo feedback SPL spikes from causing digital distortion. ([kaynak](https://www.soundonsound.com/techniques/dub-mixing))
- <a id="b74"></a>[74] mix_space: Dub mixes chain effects on returns by routing delay returns into reverb, phasers, or a noise gate tweaked until it starts 'skattering'. ([kaynak](https://www.soundonsound.com/techniques/dub-mixing))
- <a id="b75"></a>[75] Düzen: Dub arrangements are reshaped live by cycling an 8-bar or 16-bar loop and switching channel mutes a fraction before the beat. ([kaynak](https://www.soundonsound.com/techniques/dub-mixing))
- <a id="b76"></a>[76] mix_eq: Master-bus broad tonal shaping used two 6 dB Pultec-style boosts: a peak at 2.1 kHz (Q=0.38) and a high shelf at 5.5 kHz (Q=0.25). ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-arise))
- <a id="b77"></a>[77] Vokal: Lead vocal EQ used a 50 Hz high-pass filter, 4 dB low-shelf cut at 190 Hz, 3 dB dip at 4.5 kHz for nasality, and ~2 dB boost at 10 kHz. ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-arise))
- <a id="b78"></a>[78] Vokal: Lead vocal dynamics chained ~6 dB of LA2A compression into 2-3 dB of auto-release limiting (Model 670), plus automated EQ at 4.2 kHz (Q=1.2) and 6.3 kHz high shelf. ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-arise))
- <a id="b79"></a>[79] Bas: Bass EQ cut 2 dB with a 60 Hz low shelf, boosted 1 dB at 150 Hz and 2 dB at 830 Hz, with hard multi-stage vintage saturation and 6 dB LA2A compression. ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-arise))
- <a id="b80"></a>[80] Bas: Bass stereo width was added using Chorus-60 bracket-filtered around 200 Hz to keep the spread deep under cover. ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-arise))
- <a id="b81"></a>[81] kick: Kick drum received a 4 dB peaking boost at 70 Hz for weight and an 8 dB high-shelving cut at 200 Hz to tame transient clickiness. ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-arise))
- <a id="b82"></a>[82] snare_clap: Snare rim received a 10 dB peaking boost at 1 kHz for woody timbre and Pocket Limiter to smooth spiky transients. ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-arise))
- <a id="b83"></a>[83] hats_cymbals: Hi-hat close mic was brightened in the 14 kHz zone using a linear-phase graphic EQ after phase alignment with an all-pass filter on the overheads. ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-arise))
- <a id="b84"></a>[84] harmony_instrument: Organ stabs were high-pass filtered around 150 Hz and low-mid shelved down so they would not mask the bass; rhythm guitar had a 12 dB high-shelf cut at 3.7 kHz. ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-arise))
- <a id="b85"></a>[85] lead: Solo guitar used a 6.3 kHz low-pass filter, 4.5 dB peaking cut at 3 kHz, 4 dB compression, and distant reverb to sit behind the lead vocal. ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-arise))
- <a id="b86"></a>[86] mix_compression: Master-bus glue compression used around 3 dB of gain reduction at a 4:1 ratio with 30 ms attack and 400 ms release. ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-arise))
- <a id="b87"></a>[87] mix_space: Global reggae ambience used a mono RE201 spring reverb routed through a Cooper Time Cube offset L/R delay for pseudo-stereo, plus a high-passed EMT140 plate for vocals. ([kaynak](https://www.soundonsound.com/techniques/mix-rescue-arise))
- <a id="b88"></a>[88] snare_clap: Snare in a 140 BPM dub beat uses 501 Spring reverb with Phaser/Analog modulation (30% Rate, 10% Amount), bass down, treble up, driven input, and 50/50 mix. ([kaynak](https://www.attackmagazine.com/technique/tutorials/dub-style-drum-processing-for-character-and-groove/))
- <a id="b89"></a>[89] percussion: Rimshot uses hybrid delay/reverb set to 7/32 Beats, 100% Regen, Size past halfway, Diffuse ~25%, Gallop rhythmic mode, high-dampening, and full Width/Spread. ([kaynak](https://www.attackmagazine.com/technique/tutorials/dub-style-drum-processing-for-character-and-groove/))
- <a id="b90"></a>[90] hats_cymbals: Eighth-note closed hi-hats use parallel Eurorack reverb and tape delay set to 303 ms on the middle head, 35% feedback, +7 dB level, Wow at 9 o'clock, and heavy noise. ([kaynak](https://www.attackmagazine.com/technique/tutorials/dub-style-drum-processing-for-character-and-groove/))
- <a id="b91"></a>[91] hats_cymbals: Crash cymbal uses lo-fi single-head tape delay set to 2/16T (triplet sixteenths) with 85% feedback and Wow modulation, automated into self-oscillation at key moments. ([kaynak](https://www.attackmagazine.com/technique/tutorials/dub-style-drum-processing-for-character-and-groove/))
- <a id="b92"></a>[92] mix_compression: Drum bus parallel saturation uses an aux send at 100% wet (send near halfway) with 501 tape saturation, boosted bass, reduced treble, and subtle noise. ([kaynak](https://www.attackmagazine.com/technique/tutorials/dub-style-drum-processing-for-character-and-groove/))
- <a id="b93"></a>[93] kick: In a one drop beat, beat 1 has no kick; kick and sidestick or snare hit together on beat 3, while Rockers puts kicks on 1 and 3 and Steppers on all four beats. ([kaynak](https://www.musicradar.com/how-to/how-to-program-a-typical-one-drop-reggae-beat-and-add-fills))
- <a id="b94"></a>[94] hats_cymbals: One drop hi-hats drop beat 1, use a shuffled rhythm, and lead into each bar with an open hat on the last eighth-note; triplet fills use edge articulation at max velocity. ([kaynak](https://www.musicradar.com/how-to/how-to-program-a-typical-one-drop-reggae-beat-and-add-fills))
- <a id="b95"></a>[95] groove_swing: Dancehall drum programming (shown at 95 BPM) is built on a repeating dotted-note pattern of two dotted eighth-notes followed by a regular eighth-note. ([kaynak](https://www.musicradar.com/how-to/how-to-program-dancehall-drum-patterns))
- <a id="b96"></a>[96] kick: Basic dancehall places kick hits on the 1st and 4th 16th-notes of beats 1 and 3, with snare on the final regular eighth-note (or snare playing the full dotted pattern over four-on-the-floor kick). ([kaynak](https://www.musicradar.com/how-to/how-to-program-dancehall-drum-patterns))
- <a id="b97"></a>[97] snare_clap: Daniel Boyle's standard snare chain runs transient shaper Smack Attack into a dbx 160 compressor/limiter to bring up attack and punch. ([kaynak](https://www.waves.com/dub-mixing-tips-daniel-boyle))
- <a id="b98"></a>[98] mix_space: A four-aux dub setup uses Aux 1 mono spring reverb into a filter/EQ, Aux 2 stereo digital reverb, Aux 3 feedback-capable delay, and Aux 4 phaser routed into reverb and delay. ([kaynak](https://www.waves.com/dub-mixing-tips-daniel-boyle))
- <a id="b99"></a>[99] mix_eq: Master print chain runs Kramer Tape -> Puigchild Compressor -> Manny Marroquin EQ -> TG Mastering Chain mid-side EQ to remove low-end overspill on the sides, leaving final limiting to mastering. ([kaynak](https://www.waves.com/dub-mixing-tips-daniel-boyle))
- <a id="b100"></a>[100] Düzen: In roots dub production, recording starts with drums and bass as the foundation, while harmonic and melodic elements are stripped out during mixing and brought back sparsely. ([kaynak](https://www.ableton.com/en/blog/pachyman-dubbing-is-a-must/))
- <a id="b101"></a>[101] groove_swing: Reggae tempos sit between 60 and 90 BPM (averaging ~75 BPM) without strict grid quantizing; snare is nudged a few ms late and hi-hats a few ms early. ([kaynak](https://soundfingers.com/blog/reggae-dub-production/in-the-dub-studio-10-essential-reggae-music-production-tips/))
- <a id="b102"></a>[102] harmony_instrument: Offbeat guitar skank chords should be kept dry and under 150 ms with everything below 200 Hz cut; organ bubble plays straight 8ths/16ths panned opposite the guitar. ([kaynak](https://soundfingers.com/blog/reggae-dub-production/in-the-dub-studio-10-essential-reggae-music-production-tips/))
- <a id="b103"></a>[103] Bas: Reggae bass sits behind the beat, shares beat 3 with the kick, rolls off above 1 kHz, and cuts around 300 Hz for weight without mud. ([kaynak](https://soundfingers.com/blog/reggae-dub-production/in-the-dub-studio-10-essential-reggae-music-production-tips/))
- <a id="b104"></a>[104] mix_loudness: Reggae mixes are mastered gently to around -14 LUFS integrated with tape saturation on the mix bus and minimal limiting so the heavy low end breathes. ([kaynak](https://soundfingers.com/blog/reggae-dub-production/in-the-dub-studio-10-essential-reggae-music-production-tips/))

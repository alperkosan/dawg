# Davul kitleri

**Durum:** onaylandı (25 Aralık 2026), beş kit yapıldı: "Dusty Boom Bap", "Worn Tape Lo-Fi", "Jackin House", "Warehouse Techno", "Night Drive Trap".

**Amaç:** Beat yazan kişi tek tıkla, miksi hazır ve doğal duyulan bir davul takımıyla başlasın.
Başlangıç noktası Pusu Swing 2'nin beğenilen davulları.

**Yaklaşımlar**
1. Kit rafta ayrı kanallar olarak açılır. İlk sürüm böyleydi, bırakıldı: bir kit rafı ve mikseri on kanalla dolduruyordu.
2. Kit tek enstrümandır (seçilen, kullanıcı kararı): tek kanal, 4x4 pad penceresi, Piano Roll'de her nota bir davul.

**Nasıl çalışır**
- Tanım `client/src/config/drumKits.js`, açma `client/src/services/drumKits.js`, pencere `client/src/features/instrument_editor/panel/DrumKit.jsx`.
- Pad verisi `client/src/lib/audio/instruments/sample/pads.js` içinde anlatılır. Padler 36. notadan (C2) başlar ve bütün kitlerde aynı davul aynı notadadır, kit değişince desen bozulmaz.
- Padin sesi başka bir kitten de seçilebilir. Kayıtlar padlerden çıkar (`padRecordings`), elle `multiSamples` yazılmaz.
- Her davulda sertliğe göre ayrı kayıt, çoğunda her sertlikte birden çok vuruş (`velocityRange`, `roundRobinIndex`).
- Nota bitse de vuruş çınlayarak biter; yalnız durdurma, `decay` veya aynı `choke` sözcüğünü taşıyan pad keser.
- Trap'in 808'i 12-35 arası tuşlarda melodik çalar (kök 24) ve tek seslidir.
- Techno'nun `Rumble` padi kick'in alt kuyruğudur: kick ile aynı adıma yazılır. 125-140 BPM için bir vuruş boyunda.
- Davulun kendi eşitleyicisi ve doygunluğu kayda işlidir (`_mix` dosyaları). Kitin `effects` listesi mikser kanalına gider ve kullanıcının olur: pencereden kit değiştirmek bu efektleri değiştirmez.
- Lo-fi'de cızırtı ve hışırtı kapalı. Plak dokusu parçanın bütününe aittir; davula konunca yalnız davul çalarken duyulur.
- `_mix` olmayan ham kayıtları silme: ilk sürümle kaydedilen projeler onları çalar.

**Yeni kit eklemek**
1. Ham kayıt: Virtuosity Drums (CC0, yalnız gereken dosyalar), 24 bit WAV olarak `wav/`, DAWG'ın kendi davulları `eski/`.
2. Tarif: `docs/drum-kits/boom_bap.py` veya `lofi.py HEDEF`; davul makinesi sesleri sentezlenen kitler `elektronik.py house|techno HEDEF`; ortak adımlar (hizala, eşitle, FLAC yaz) `ortak.py` içinde.
3. Tek tek vuruşu beğenilen referansla bant bant ölç; kulakla son karar kullanıcının.
4. Davul başına efekt gerekiyorsa `docs/drum-kits/miks.mjs` içine yaz ve `node miks.mjs KIT` ile kayda işle. Trap'in ham Kick, Snare ve Clap'i depoda yok; önce `elektronik.py trap` ile üretilir.
5. `DRUM_KITS` listesine ekle, `CREDITS.md`'yi güncelle. Testler listedeki her kiti kendiliğinden denetler.

**Sırada:** elektrik bas, elektro gitar, yaylılar. Eksik sesler `docs/genre-reference/README.md` içinde.

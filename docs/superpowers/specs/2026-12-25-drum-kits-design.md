# Davul kitleri

**Durum:** onaylandı (25 Aralık 2026), "Dusty Boom Bap", "Worn Tape Lo-Fi", "Jackin House" ve "Warehouse Techno" yapıldı.

**Amaç:** Beat yazan kişi tek tıkla, miksi hazır ve doğal duyulan bir davul takımıyla başlasın.
Başlangıç noktası Pusu Swing 2'nin beğenilen davulları.

**Yaklaşımlar**
1. Kit rafta ayrı kanallar olarak açılır (seçilen). Adım görünümü, kanal başına miks ve swing aynen çalışır.
2. Tek kanalda, tuşlara dizili kit. Raf adım görünümü yalnız tek perdeli kanallarda var; davul yazmak piyano rulosuna kalırdı.

**Nasıl çalışır**
- Tanım `client/src/config/drumKits.js`, açma `client/src/services/drumKits.js`. Kit = kanallar + efektler + ortak bus.
- Her davulda sertliğe göre ayrı kayıt, her sertlikte 2-4 vuruş (`velocityRange`, `roundRobinIndex`).
- `oneShot`: nota bitse de vuruş çınlayarak biter, yalnız durdurma veya susturma keser.
- `chokeGroup`: aynı gruptaki kanallar birbirini susturur. Dışa aktarma kanalları sırayla planladığı için iki yönlü bakılır (`chokeGroups.js`).
- Kitin kendi `effects` listesi ortak bus'a gider. Lo-fi'nin cızırtısı ve bant dalgalanması ayrı kayıt değil, oradaki `Vinyl`.
- Techno'nun `Rumble` kanalı kick'in alt kuyruğudur: kick ile aynı adıma yazılır, kick vururken susar ve iki vuruş arasında kabarır. 125–140 BPM için bir vuruş boyunda.
- Sertliği ses seviyesi verir; kayıtlar bu yüzden katmanlar arasında eşit seviyeye getirilir.

**Yeni kit eklemek**
1. Ham kayıt: Virtuosity Drums (CC0, yalnız gereken dosyalar), 24 bit WAV olarak `wav/`, DAWG'ın kendi davulları `eski/`.
2. Tarif: `docs/drum-kits/boom_bap.py` veya `lofi.py HEDEF`; davul makinesi sesleri sentezlenen kitler `elektronik.py house|techno HEDEF`; ortak adımlar (hizala, eşitle, FLAC yaz) `ortak.py` içinde.
3. Tek tek vuruşu beğenilen referansla bant bant ölç; kulakla son karar kullanıcının.
4. `DRUM_KITS` listesine ekle, `CREDITS.md`'yi güncelle. Testler listedeki her kiti kendiliğinden denetler.

**Sırada:** trap/drill. Eksik sesler `docs/genre-reference/README.md` içinde.

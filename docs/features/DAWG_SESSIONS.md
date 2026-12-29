# DAWG Sessions

## Tek ekran

Medya → Sessions çevrimiçi müzisyenleri gösterir. Müzisyenin kartından veya bir Collab etiketinden de davet gönderilebilir. Proje sahibi yeni bir özel proje açar ya da kayıtlı özel bir projeyi seçer. Davet 90 saniye geçerlidir. Bir kullanıcının sekmelerinden herhangi biri son 45 saniyede bağlantı bildirdiyse çevrimiçi görünür.

Daveti gönderen kişi moderatördür. İki müzisyen aynı anda odadadır. Stüdyoyu her an yalnız bir kişi düzenler.

- **Onaylı** modda diğer müzisyen kontrol ister. Kontrolü elinde tutan kişi üst çubuktan devreder.
- **Serbest** modu moderatör açıp kapatır. Diğer müzisyenin stüdyoya ilk tıklaması yalnızca devralma isteğidir. Düzenleyen kişi tuşu ve işaretçiyi bırakınca istemci son değişikliği kaydeder. Sunucu hâlâ geçerli olan isteği onaylayınca yeni müzisyen düzenlemeye başlar. Bağlantı veya kayıt sorunu otomatik devri durdurur.
- Konuk ayrılabilir. Çevrimdışı kalan konuğun kontrolünü moderatör geri alabilir. Moderatör kontrol kendisindeyken **Kaydet ve bitir** ile taslağı asıl projeye kaydeder. Kaydetmeden bitirmek asıl projeyi değiştirmez.

## Ortak dinleme

Kontrol kimdeyse çalma, duraklatma, durdurma, konum değiştirme, Pattern ve Parça seçimi ondan gelir. Her iki tarayıcı da sesleri kendi stüdyo motorunda üretir. Dinleyici, üst çubuktaki kulaklık düğmesiyle kendi sesini durdurup yeniden açabilir. Yeniden açtığında, sayfayı tazeleyip stüdyoya tekrar girdiğinde veya bağlantı düzeldiğinde çalınan konumu yakalar. Tarayıcı otomatik sesi engellerse dinleyicinin düğmeye basması gerekir.

İstemci sunucu saatini gidiş dönüş süresiyle tahmin eder. Çalma konumunu hesaplarken ağda geçen süreyi, tempo değişikliklerini ve döngüyü dikkate alır. Kontrol sahibi çalma boyunca yaklaşık 1,2 saniyede bir konum yollar. 8 saniye boyunca güncel konum alınamazsa dinleyicinin motoru duraklar. Yeni konum geldiğinde devam eder.

## Oda sohbeti

İki katılımcı da kontrol istemeden yazabilir. Enter gönderir, Shift + Enter yeni satır açar, Escape paneli kapatır. Kapalı panelde okunmamış mesaj sayısı görünür. İletilemeyen mesaj aynı kimlikle tekrar denenebilir. Sohbet açıkken metin alanındaki kısayollar notaları veya çalma durumunu değiştirmez.

Mesajlar odanın ömrü boyunca tutulur. Yeniden bağlanınca son 100 mesaj gelir. Mesaj başına 1.000 karakter ve kullanıcı başına dakikada 30 yeni mesaj sınırı vardır. Konuk ayrıldığında erişimi biter, moderatör kapanışa kadar geçmişi okuyabilir. Oda kaydedilse de iptal edilse de mesajlar silinir. Yazışmalar projeye ve Medya paylaşımına girmez.

## Ortaklık ve Medya

Konuk müzikal içeriği değiştiren bir taslak kaydettiğinde sunucu bu katkıyı oturumda işaretler. Sadece daveti kabul etmek, ekranı takip etmek veya panel değiştirmek yeterli olmaz. Konuk erken ayrılsa da proje sahibi taslağı başarıyla kaydederse katkı aynı veritabanı işlemi içinde kalıcı olur. Aynı kişi proje başına bir kez görünür. Birden çok oturumda farklı müzisyenler eklenebilir.

`project_credits` kullanıcı kimliğini tutar. Proje ve Medya yanıtlarındaki `collaborators` alanı güncel profillerden hesaplanır. Yüklenen proje verisi ortak atayamaz. Bu kayıt dosya, okuma veya düzenleme izni vermez. Proje yöneticisinin erişim denetimi için kullandığı `project_collaborators` ayrı kalır.

Proje sahibi **Projeler → Collab** ile projelerini süzebilir, kullanıcı adıyla arayabilir. Medya paylaşımında ortaklar otomatik etiketlenir. **Medya → Etkileşimler → Collab** hem proje sahibine hem ortaklara yayınlanan işleri gösterir. Yayından kaldırılan bir iş bu listeden çıkar. Kayıtlı ortaklar korunur. Bir remiksin kendi ortakları kaynak eserden bağımsızdır.

## Sunucu ve istemci

- Sunucu başlarken 010–015 SQL geçişlerini uygular. Yerel testte yalnız deneme veritabanına bağlı ayrı bir API kullanın. `TEST_API_URL` ve `DATABASE_URL` aynı yalıtılmış ortama işaret etmelidir. Medya bütünleşme testleri bu ortamda örnek Medya verisi gerektirir.
- `/api/studio` daveti, katılımcıları, taslağı ve kontrolü yönetir. `epoch` kontrol değiştiğinde, `seq` taslak kaydedildiğinde artar. Açık odada sıradan proje kayıtları engellenir. Oturum kaydı, açılıştaki proje sürümünü denetler.
- `/ws/studio` için kimlik doğrulamalı HTTP çağrısı 30 saniyelik tek kullanımlık bilet üretir. İlk mesaj bileti taşır. Bağlantı panel konumları, seçimler, imleçler ve oda durumunu iletir. Proje taslağı HTTP üzerinden kaydedilir.
- Oturumdaki `/playback` çağrısı her kontrol devri ve taslak sürümü için yalnızca son geçerli konumu tutar. Geç gelen eski konum bir durdurma işlemini geri alamaz. `/messages` çağrılarında sunucu göndereni doğrular ve oda içinde sıra numarası verir. Odaya son mesajın numarası bildirilir. Mesaj metni yalnızca üye denetiminden geçen HTTP okumasıyla alınır.
- Üretimde göreli `/api` kullanan istemci, `VITE_STUDIO_WS_URL` ayarlanmamışsa görünümü HTTP ile yaklaşık 480 ms aralıklarla eşitler. Düşük gecikme için bu değişkeni kalıcı WebSocket sunucusunun tam `wss://…/ws/studio` adresine ayarlayın. İki eş aynı odanın aynı sunucu sürecine bağlanmalıdır. Mevcut bellek içi bağlantı listesi farklı sunucu süreçleri arasında imleç iletmez.

## Sınırlar

Tek ekran, paylaşılan stüdyo panellerini ve imleçleri izletir. Kişisel cihaz ayarları paylaşılmaz. İki farklı fiziksel cihazda örnek hassasiyetinde ses eşzamanı garanti edilmez. Canlı mikrofon aktarımı veya yeni yerel kayıtların paylaşımı yoktur. Bağımsız ekranlarda eşzamanlı düzenleme beklemededir.

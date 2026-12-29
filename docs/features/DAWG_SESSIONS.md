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

- API başlarken 010–017 SQL geçişlerini uygular. Yerel testte yalnız deneme veritabanına bağlı ayrı bir API kullanın. `TEST_API_URL` ve `DATABASE_URL` aynı yalıtılmış ortama işaret etmelidir. Medya bütünleşme testleri bu ortamda örnek Medya verisi gerektirir.
- `/api/studio` daveti, katılımcıları, taslağı ve kontrolü yönetir. `epoch` kontrol değiştiğinde, `seq` taslak kaydedildiğinde artar. Açık odada sıradan proje kayıtları engellenir. Oturum kaydı, açılıştaki proje sürümünü denetler.
- `/ws/studio` için kimlik doğrulamalı HTTP çağrısı 30 saniyelik tek kullanımlık bilet üretir. İlk mesaj bileti taşır. Bağlantı panel konumları, seçimler, imleçler ve oda durumunu iletir. Proje taslağı HTTP üzerinden kaydedilir.
- Oturumdaki `/playback` çağrısı her kontrol devri ve taslak sürümü için yalnızca son geçerli konumu tutar. Geç gelen eski konum bir durdurma işlemini geri alamaz. `/messages` çağrılarında sunucu göndereni doğrular ve oda içinde sıra numarası verir. Odaya son mesajın numarası bildirilir. Mesaj metni yalnızca üye denetiminden geçen HTTP okumasıyla alınır.
- İstemci önce bir bilet ister. API odanın adresini `wsUrl` ile döndürür. Sunucu adresi tanımlanmamışsa üretimde göreli `/api` ile HTTP çalışmaya devam eder. Geliştirmede API’nin kendi WebSocket yolu kullanılabilir.

## Kalıcı oda sunucusu

API, taslaklar ve erişim izinleri için tek otoritedir. WebSocket hizmeti bağımsız bir Node sürecinde çalışır. İstemciler yalnızca izin verilen ekran bilgilerini ve çalma konumunu iletir. WebSocket üzerinden taslak, sohbet metni veya genel API erişim anahtarı gönderilmez.

1. API ile aynı PostgreSQL veritabanını kullanın. Önce API geçişlerini tamamlayın. 016 oda ve mesaj değişikliklerini işlem tamamlandığında bildirir. 017 son taslak değişikliklerini saklar. WebSocket süreci kendi başına şemayı değiştirmez.
2. Sunucunun paket dizininde `npm ci` ve `npm run build` çalıştırın. Hizmeti sürekli çalışan bir süreç olarak `npm run start:studio` ile başlatın. Yerel geliştirme komutu `npm run dev:studio`. Varsayılan adres `127.0.0.1:3010`. TLS sonlandıran ters vekil `/ws/studio` yükseltmesini bu sürece aktarmalıdır.
3. `GET /health` sürecin çalıştığını, `GET /ready` PostgreSQL bildirimlerini dinleyebildiğini gösterir. İkinci uç 200 vermeden trafiği yönlendirmeyin. Dinleyici koparsa 503 döner. Mevcut bağlantılar 1012 ile kapanır ve istemciler HTTP’ye geçer.
4. İstemcinin güvendiği adresleri derleme sırasında tanımlayın. API’de adres listesini açın. Her bir adres tek bir kalıcı sürece gitmelidir. Bir adresin arkasında rastgele süreç seçimi aynı odadaki katılımcıları birbirinden ayırır.

| Ayar | Nerede | İşlev |
| --- | --- | --- |
| `DATABASE_URL` | API ve oda sunucusu | Aynı veritabanına sorgu bağlantısı |
| `STUDIO_WS_DATABASE_URL` | Oda sunucusu | Kalıcı PostgreSQL oturumu ile LISTEN bağlantısı. Ana URL işlem bazlı havuz kullanıyorsa doğrudan bağlantı verin. Boşsa ana URL kullanılır. |
| `STUDIO_WS_URLS` | API ve oda sunucuları | Virgülle ayrılmış aynı tam adresler. Örnek `wss://a.example/ws/studio,wss://b.example/ws/studio`. Yerelde `ws://127.0.0.1:3010/ws/studio` kullanılabilir. |
| `STUDIO_WS_SELF_URL` | Her oda sunucusu | Birden fazla adres varsa bu sürecin listedeki tam adresi |
| `STUDIO_WS_HOST`, `STUDIO_WS_PORT` | Oda sunucusu | Dinlenecek arayüz ve port |
| `CORS_ORIGIN` | Oda sunucusu | Tarayıcıların geldiği tam ve güvenilir site adresleri, virgülle ayrılır |
| `STUDIO_WS_TRUST_PROXY` | Oda sunucusu | Gerekiyorsa yalnız güvenilen vekil IP ve ağları. Varsayılan olarak yönlendirme başlıklarına güvenilmez. Dakikada IP başına 360 bağlantı açılışı sınırı vardır. |
| `VITE_STUDIO_WS_ORIGINS` | İstemci | API’den farklı güvenilir kökenler, örneğin `wss://a.example,wss://b.example`. Yolu eklemeyin. |
| `VITE_STUDIO_WS_URL` | İstemci | Önceden tanımlanmış tek sunuculu kurulumlar için tam adres |

Birden fazla süreçte API oda kimliğine göre tutarlı adres seçer. Liste değişirken taşınacak odaların bağlantılarını kapatın ve biletleri yeni liste üzerinden yenileyin. İstemci yeni bağlantının ilk yetkili oda verisi gelene kadar HTTP yolunu korur. Sunucu yeniden başlarken istemci yeni biletle aralıklı deneme yapar. Yetki iptali 1008 ile sonlandırılır.

Oda üyeliği, kontrol, çalma ve son mesaj numarası aynı sorguyla okunur. Her bağlantının yetkisi ayrıca denetlenir. İki taraf WebSocket kullanırken imleç hareketi veritabanına yazılmaz. Bir taraf HTTP’ye geçerse sorgu anında diğer tarafın son görünümü aktarılır. Arka planda her oda beş saniyede bir yeniden doğrulanır.

### Çalma konumunun iletimi

Bağlantı ilk oda yanıtında `livePlayback: true` döndürürse kontrolü elinde tutan istemci çalma konumunu WebSocket üzerinden de gönderir. Sunucu her örnekte oda üyeliğini, kontrolü, proje sürümünü ve sıra numarasını yeniden doğrular. Onaylanan konum karşı tarafa iletilir. Gelen paket bir projeyi değiştiremez.

Aynı sıra numarasını taşıyan HTTP isteği son konumu kaydeder. Bu yol WebSocket kesilirse veya bir katılımcı HTTP kullanıyorsa dinlemeyi sürdürür. Her istemci eski ve yinelenen sıra numaralarını eler. WebSocket teslim süresi ses cihazlarının senkronunu veya kalıcı kaydın tamamlandığını göstermez.

## Taslağın iki yönlü aktarımı

İlk GET tam taslağı ve `snapshotDelta: 1` desteğini döndürür. Tek düzenleyici `epoch` ve `seq` ile birlikte ya tam `projectData` ya da küçük bir `changes` listesi gönderir. En çok 128 işlem, 16 seviye ve 256 KiB değişiklik kabul edilir. Sunucu değişiklikleri kilitli güncel sürüme uygular. Tam taslak şeması, dosya izinleri, katkı ve boyut kuralları her iki yolda da geçerlidir.

İzleyicide tam olarak bir önceki sürüm varsa `?fromSeq=N&fromEpoch=E` ile son değişiklikler istenir. Eski istemci, sürüm atlama, kontrol devri veya tutarsız yanıt durumunda tam taslak kullanılır. Tam kayıt, kontrol devri, konuğun ayrılması veya odanın kapanması kayıtlı farkı temizler. Bu mekanizma sürüm geçmişi sağlamaz.

## Yerel doğrulama

Yalıtılmış PostgreSQL ve iki ayrı Node süreci kullanın. `TEST_API_URL` yerel API’ye, `TEST_STUDIO_WS_URL` API’nin döndürdüğü tam yerel WebSocket adresine işaret eder. Sunucu paketinde `npx vitest run src/__tests__/studio-gateway-e2e.test.ts` iki katılımcıyı, HTTP geçişini ve üyelik iptalini sınar. Gömülü bağlantı testlerini `STUDIO_WS_URLS` tanımlanmayan ayrı bir API ile çalıştırın. PostgreSQL bildirim testi için `STUDIO_EVENTS_TEST_SOCKET` değişkenine geçici yerel Unix soketi dizinini verin.

## Sınırlar

Tek ekran, paylaşılan stüdyo panellerini ve imleçleri izletir. Kişisel cihaz ayarları paylaşılmaz. İki farklı fiziksel cihazda örnek hassasiyetinde ses eşzamanı garanti edilmez. Canlı mikrofon aktarımı veya yeni yerel kayıtların paylaşımı yoktur. Bağımsız ekranlarda eşzamanlı düzenleme beklemededir.

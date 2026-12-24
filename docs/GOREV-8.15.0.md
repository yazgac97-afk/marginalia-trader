# Marginalia Trader 8.15.0 · Kendime görev metni

24 Aralık 2026 · Temel sürüm: 8.14.0 (`test/8.14.0`) · Kullanıcı: Eray

## Eray ne istedi (kendi sözleriyle)

> math kısmında yani ai tuşlarının yaptıklarını beğenmiyorum çok daha anlaşılır işler lazım. bir de aralık seçme özelliği lazım. text'de bir şeyi highlight edince hemen başka taraflar da highlight ediliyor kısmı çözmen lazım.

Ayrıca yeni sürümün tanıtımını istedi.

## Değişmeyecekler

- Kayıtlı kitaplara, notlara ve eski vurgulara dokunma. Veri biçimi aynı kalsın.
- Düğmelerin yeri, adı ve sırası aynı kalsın. Yalnızca istenen üç şey değişsin.
- Gerçek anahtar, özel kitap ya da ücretli istek kullanma. Üretim yayını yapma.
- Daha önce çalışan her test yine çalışsın.

---

## 1 · Vurgu başka yerlere sıçrıyor

**Ölçtüğüm (gerçek fare hareketi, senin iki kitabın, iki sürümde aynı 298 seçim):**

| Kitap | 8.14.0: başka yer de boyandı | 8.15.0 |
|---|---|---|
| Tradermath kitapçığı | 179 seçimin 64'ünde | 0 |
| Basics of Quantitative Finance (formüllü PDF) | 119 seçimin 44'ünde | 0 |
| Toplam | 298'de 108 | 298'de 0 |

Seçimler bilerek özensiz yapıldı: kelimenin biraz üstünden, sol kenardan, iki satır arasından, satır sonunu geçerek ve aşağıdan yukarı. 8.14.0'da boyanan yer, seçilen yerden 900 px uzakta olabiliyordu.

İki satırın tam arasında bırakınca, hangi satıra yakınsa o alınır; bu bir sıçrama değil.

**Tanıtım resimlerini hazırlarken gördüğüm ve düzelttiğim ayrıntılar:**

- Uzun aralıkta her sayfanın üst başlığı ve sayfa numarası da boyanıyordu. Artık metne dahil değil.
- Üst üste binen parçalar daha koyu lekeler bırakıyordu. Artık her yer tek ton.
- Kök işareti (√) bir üst satıra taşan küçük bir leke yapıyordu. Artık kendi satırında.
- Toplam işareti (∑) önündeki kesir ve üstündeki, altındaki harfler ayrı satır sanılıyordu. Artık formül tek parça seçiliyor. Beş kitabın 11.000'den fazla satırını eskisiyle karşılaştırdım; değişen her satır yalnızca bu tür formüllerdi.
- Tablolar iki sütunlu yazı sanılabiliyordu; bir satırı seçerken alttaki satırlar da boyanıyordu. Artık tablo satır satır, gerçek iki sütunlu yazı sütun sütun okunuyor. 511 sayfalık kitapçığın her sayfasında kontrol edildi.
- Grafiklerin yan yazıları (dikey eksen adı) seçimi bozabiliyordu. Artık bozmuyor, istersen ayrıca seçiliyor.
- “Worked example” düğmesinin adı masaüstünde “Worked exam…” diye kesiliyordu. Artık tam okunuyor.

**Neden:** Tarayıcı seçimi sayfada göründüğü yere göre değil, PDF dosyasındaki sıraya göre yapıyor. Harflerin arası ve kenarlar da "hiçbir yere" ait değil; oraya basınca seçim sayfanın başından başlıyor. 8.14'te yalnızca satır sonu düzeltilmişti.

**Yapılacak:** Her sayfa için "ne nerede görünüyor" haritası çıkar (satırlar, sütunlar, kesirler). Metin katmanını bu sıraya diz ve boşlukları en yakın satıra ait yap. Vurguyu yalnızca harflerin kendisinden hesapla.

**Bitti sayılması için:**
- Aynı ölçümde, bütün başlangıç ve bitiş biçimlerinde başka yer boyanmayacak (iki kitapta, masaüstü ve telefon genişliğinde).
- Kaydedilen vurgu, ekranda seçilenle aynı olacak.
- İki sütunlu sayfada sol sütunu seçince sağ sütun boyanmayacak.
- Kement, alan seçme, arama işareti, basılı tutma ve sayfa çevirme bozulmayacak.

## 2 · Aralık seçme

**Bugün:** Sayfa aralığı var (Select → Several pages… → 3-7). Metinde uzun bir bölümü seçmek için fareyi basılı tutup sayfalarca sürüklemek gerekiyor; telefonda neredeyse imkânsız.

**Yapılacak:** Select menüsüne **Range: from here to there**. Başladığı kelimeye tıkla, istediğin kadar kaydır, bittiği kelimeye tıkla. Arada kaç sayfa olursa olsun hepsi seçilsin ve bildiğin seçim menüsü açılsın (Explain, Translate, Highlight, Chat…).

**Bitti sayılması için:**
- Aynı sayfada, sonraki sayfada ve on sayfa ötede çalışacak; ters sırayla tıklanınca da.
- Başlangıç işareti görünecek; Esc, Android Geri ve Cancel vazgeçirecek.
- Telefonda sürüklemeden, iki dokunuşla yapılacak.
- EPUB'da aynı bölüm içinde çalışacak; olmadığı yerde nedenini söyleyecek.

## 3 · Matematik düğmeleri daha anlaşılır olacak

**Eleştirim (düğmelerin arkasındaki metinleri tek tek okudum):**

1. Anlatım "finans uygulayıcısı" için yazılmış; hiç bilmeyene göre değil.
2. Önce formül ve sembol tablosu geliyor, örnek en sona kalıyor. Öğrenen insan tersini ister.
3. "Aynı şeyi iki kez söyleme" ve "kısa yaz" kuralları, bir adımı bir de günlük sözle söylemeyi yasaklıyor.
4. Tablolar beş sütunlu; telefonda okunmuyor.
5. Bir adımda birkaç işlem birden yapılıyor, neden yapıldığı yazmıyor.
6. Formula logic, breakdown, explainer ve dissector neredeyse aynı şeyi anlatıyor; hangisine basılacağı belli değil.

**Yeni kurallar (bütün matematik düğmeleri):**

- Hiç bilmeyen birine anlatır gibi. Önce günlük hayattan küçük bir durum ve yuvarlak sayılar.
- **Önce sayılarla, sonra harflerle.** Formül, az önce yapılan hesabın harfli hali olarak gelsin.
- Bir adımda tek işlem. Her adım üç satır: ne yapıyoruz, işlem, ne buldum.
- Baştan sona aynı örnek ve aynı sayılar.
- Her sembol: nasıl okunur, günlük dille ne, örnekteki değeri. En fazla üç sütun.
- Kısa cümle. Terim geçiyorsa aynı cümlede açıkla. "Açıkça görülür ki" yok.
- Sonda bir tane "sıra sende" sorusu, cevabı kapalı.

**Her düğmenin tek işi olsun:**

| Düğme | Cevapladığı soru |
|---|---|
| Explain math | Bu ne demek? Sıfırdan, tek örnekle |
| Symbols | Bu harfler ne? |
| Formula logic | Formül neden böyle görünüyor? Parça parça kuruluşu |
| Formula breakdown | Her parça sonucu nasıl değiştirir? |
| Formula explainer | Cümle gibi nasıl okunur? |
| Worked example | Sayıyla nasıl yapılır? |
| Formula dissector | Formülün üstünde hangi parça ne? |
| Worked-example dissector | Kitaptaki örnekte her sayı nereden geldi? |
| Derivation dissector | Bir satırdan diğerine nasıl geçildi? |
| Key formulas, Memorize, Teach, Intuition | Aynı görev, yeni sade anlatım kurallarıyla |

Ayrıca matematik cevaplarının altında iki düğme: **Simpler** (hâlâ anlamadım, daha basit) ve **Another example** (başka sayılarla).

**Bitti sayılması için:**
- Her matematik düğmesi AI'a yeni kuralları gönderecek (testle).
- Uzunluk seçimi (S, M, L, XL) çalışmaya devam edecek; kısa seçilince de örnek düşmeyecek.
- Adımlar ekranda birbirinden ayrı görünecek; telefonda yan kaydırma olmayacak.
- Matematik dışındaki düğmelerin metni değişmeyecek (testle).

## Teslim

Testler, Windows zip, APK, öncesi/sonrası görüntüler, tanıtım. Denenmeyen her şey açıkça yazılacak: gerçek AI cevabı, gerçek telefon.

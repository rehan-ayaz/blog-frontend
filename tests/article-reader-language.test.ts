import assert from "node:assert/strict";
import test from "node:test";
import { languageName, readingLanguage } from "../lib/article-reader-language";

const samples: Record<string, string> = {
  ar: "شحن السيارات بالطاقة الشمسية في باكستان الدليل الكامل للتكلفة والتركيب. تعتمد الأنظمة الحديثة اليوم على تقنيات متطورة تسمح للمستخدمين بمراقبة عملية الشحن عن بعد.",
  ur: "یہ اردو زبان میں پڑھنے کے لیے ایک مکمل مضمون ہے۔ پاکستان میں برقی گاڑیوں کو شمسی توانائی سے چارج کرنے کے فوائد اور اخراجات کے بارے میں معلومات حاصل کریں۔",
  en: "This article explains how electric cars can be charged with solar energy. Homeowners can reduce their electricity costs by installing solar panels on the roof.",
  nl: "Dit artikel gaat over elektrische voertuigen en zonne-energie. In Nederland worden steeds meer elektrische auto's gebruikt voor het dagelijkse vervoer.",
  de: "Dieser Artikel beschreibt Elektroautos und Solarenergie. Die Kosten für das Laden eines Elektroautos hängen vom Strompreis und dem Verbrauch ab.",
  tr: "Bu makale elektrikli araçlar ve güneş enerjisi hakkındadır. Türkiye genelinde elektrikli otomobil kullanımı giderek artmaktadır.",
  hi: "यह लेख इलेक्ट्रिक वाहनों और सौर ऊर्जा के बारे में है। भारत में सौर ऊर्जा का उपयोग तेजी से बढ़ रहा है।",
  fr: "Cet article explique comment recharger une voiture électrique avec des panneaux solaires. Les propriétaires peuvent réduire leur facture et protéger l'environnement.",
  es: "Este artículo explica cómo cargar un coche eléctrico con energía solar. Los propietarios pueden reducir sus gastos de electricidad utilizando paneles solares.",
  fa: "این مقاله درباره خودروهای برقی و انرژی خورشیدی است و هزینه های شارژ خودرو را بررسی می کند.",
  zh: "这篇文章介绍电动汽车和太阳能充电技术。太阳能电池板可以帮助家庭降低电费，提高能源使用效率。",
  ja: "この記事では電気自動車と太陽光発電について説明します。家庭にソーラーパネルを設置することで電気代を節約できます。",
  ko: "이 기사에서는 전기 자동차와 태양광 발전에 대해 설명합니다. 태양광 패널을 설치하면 전기 요금을 줄일 수 있습니다."
};

test("article language detection distinguishes Arabic, Urdu and eleven other article languages", () => {
  for (const [language, text] of Object.entries(samples)) assert.equal(readingLanguage(text), language, language);
  assert.equal(readingLanguage(samples.ar! + " SolaX EV British Wanhos 2026"), "ar");
  assert.equal(readingLanguage(samples.ur! + " SolaX EV 2026"), "ur");
});

test("explicit article language is canonicalized and unknown content has no English fallback", () => {
  assert.equal(readingLanguage(samples.ar!, "AR-jo"), "ar-JO");
  assert.equal(readingLanguage(samples.ar!, "not-a-valid-language-tag!"), "ar");
  for (const text of ["", "2026 😀 !!!!", "Hello"]) assert.equal(readingLanguage(text), "und");
  assert.equal(languageName("ar"), "Arabic");
});


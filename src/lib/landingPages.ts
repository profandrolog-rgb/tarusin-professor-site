import { PEDIATRIC_PATH, PEDIATRIC_TITLE, PEDIATRIC_DESCRIPTION, landingDiseaseSlugs } from "./pediatricLanding";

export interface LandingTopic { title: string; text?: string; articleSlug?: string }
export interface LandingPageConfig {
  path: string;
  title: string;
  description: string;
  h1: string;
  introduction: string[];
  topics: LandingTopic[];
  operations?: {
    heading?: string;
    notice?: string;
    linkArticles?: boolean;
    requiresInPersonConsultation: boolean;
    pricing: "after-consultation";
    items: LandingTopic[];
  };
  ultrasound?: string[];
}

export const pediatricPage: LandingPageConfig = {
  path: PEDIATRIC_PATH, title: PEDIATRIC_TITLE, description: PEDIATRIC_DESCRIPTION,
  h1: "Детский уролог-андролог в Москве",
  introduction: [
    "Я — Дмитрий Игоревич Тарусин, профессор, доктор медицинских наук, основатель детской урологии-андрологии в России. У меня 42 года клинического опыта.",
    "Принимаю в Москве в Клинике доктора Матара. Провожу и онлайн-консультации — записаться можно по тому же телефону.",
  ],
  topics: landingDiseaseSlugs.map(articleSlug => ({ title: "", articleSlug })),
};

export const adultPage: LandingPageConfig = {
  path: "/urolog-androlog-moskva/",
  title: "Уролог-андролог в Москве — проф. Тарусин Д.И. | Мужское здоровье, приём взрослых",
  description: "Уролог-андролог, профессор Тарусин Д.И. Приём взрослых и детей в Москве и онлайн. Первичная консультация 10 000 ₽, повторная 8 000 ₽. Запись по телефону.",
  h1: "Уролог-андролог в Москве",
  introduction: [
    "Я — Дмитрий Игоревич Тарусин, профессор, доктор медицинских наук. Уролог-андролог детский и взрослый, детский хирург, специалист УЗИ.",
    "Принимаю взрослых и детей в Клинике доктора Матара на Коровинском шоссе. Онлайн-консультации тоже доступны — запись по тому же телефону.",
  ],
  topics: [
    { title: "Мужское бесплодие", text: "На консультации обсуждаем вопросы мужского репродуктивного здоровья и дальнейшего обследования." },
    { title: "Эректильная дисфункция", text: "Обсуждаем нарушения эрекции и вопросы сексуального здоровья, определяем дальнейший подход индивидуально.", articleSlug: "sindrom-trevozhnogo-ozhidaniia-neudachi-muzhchin" },
    { title: "Реабилитация мышц тазового дна", text: "На приёме обсуждаем состояние мышц тазового дна и возможности реабилитации." },
  ],
  operations: {
    requiresInPersonConsultation: true,
    pricing: "after-consultation",
    items: [
      { title: "Варикоцеле", articleSlug: "varicocele" },
      { title: "Водянка яичка", articleSlug: "gidrotsele-vodyanka-obolochek-yaichka" },
      { title: "Паховая грыжа", articleSlug: "pahovaya-gryzha-u-detey" },
      { title: "Пупочная грыжа" },
      { title: "Искривление полового члена", articleSlug: "iskrivleniya-polovogo-chlena" },
      { title: "Обрезание и пластика крайней плоти", articleSlug: "fimoz-u-malchikov" },
      { title: "Гинекомастия", articleSlug: "ginekomastiya" },
    ],
  },
  ultrasound: [
    "УЗИ полового члена с фармакодопплерографией", "УЗИ простаты", "УЗИ почек", "УЗИ мочевого пузыря",
    "Комплексное УЗИ (яички, придатки, простата, семенной канатик, вены семенного канатика)",
  ],
};

export const surgeonPage: LandingPageConfig = {
  path: "/detskiy-khirurg-moskva/",
  title: "Детский хирург в Москве — проф. Тарусин Д.И. | Консультация и операции",
  description: "Детский хирург, профессор Тарусин Д.И. Операции у детей — только после очной консультации. Приём в Москве и онлайн. Консультация 10 000 ₽.",
  h1: "Детский хирург в Москве",
  introduction: [
    "Я — Дмитрий Игоревич Тарусин, профессор, доктор медицинских наук. Уролог-андролог детский и взрослый, детский хирург, специалист УЗИ.",
    "Принимаю в Москве в Клинике доктора Матара. Провожу и онлайн-консультации — записаться можно по тому же телефону.",
  ],
  topics: [],
  operations: {
    heading: "Операции у детей",
    notice: "Операции — ТОЛЬКО после очной консультации, никогда без неё.",
    linkArticles: true,
    requiresInPersonConsultation: true,
    pricing: "after-consultation",
    items: [
      { title: "Паховая грыжа", articleSlug: "pahovaya-gryzha-u-detey" },
      { title: "Пупочная грыжа" },
      { title: "Водянка яичка", articleSlug: "gidrotsele-vodyanka-obolochek-yaichka" },
      { title: "Низведение яичка при крипторхизме", articleSlug: "kriptorhizm" },
      { title: "Орхэктомия" },
      { title: "Фимоз — обрезание и пластика с сохранением крайней плоти", articleSlug: "fimoz-u-malchikov" },
      { title: "Удаление новообразований" },
      { title: "Вросший ноготь", articleSlug: "vrosshiy-nogot-u-rebenka-prichiny-simptomy-lechenie" },
    ],
  },
};

export const scrotalUltrasoundPage: LandingPageConfig = {
  path: "/uzi-moshonki-moskva/",
  title: "УЗИ мошонки и яичек в Москве — проф. Тарусин Д.И. | Детям и взрослым",
  description: "УЗИ мошонки и яичек детям и взрослым проводит сам врач — профессор Тарусин Д.И., уролог-андролог. УЗИ репродуктивной системы 5 900 ₽. Запись по телефону.",
  h1: "УЗИ мошонки и яичек в Москве",
  introduction: [
    "УЗИ проводит сам врач — Дмитрий Игоревич Тарусин, профессор, уролог-андролог детский и взрослый. Обследую детей и взрослых.",
    "Принимаю в Москве в Клинике доктора Матара. Записаться можно по телефону.",
  ],
  topics: [],
  ultrasound: [
    "УЗИ полового члена с фармакодопплерографией", "УЗИ простаты", "УЗИ почек", "УЗИ мочевого пузыря",
    "Комплексное УЗИ (яички, придатки, простата, семенной канатик, вены семенного канатика)",
  ],
};

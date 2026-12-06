import type { RouteRecord } from "vite-react-ssg";
import { lazy } from "react";
// Побочный эффект: таймаут запросов обновления токена (см. файл).
import "./lib/authRequestTimeout";
import RootLayout from "./RootLayout";
import LangBoundary from "./components/LangBoundary";
// Index страница оставлена eager — это LCP/главная.
import Index from "./pages/Index";
import NotFound from "./pages/NotFound";
import { diseaseLoader, diseaseStaticPaths } from "./loaders/diseaseLoader";
import { parentsLoader } from "./loaders/parentsLoader";
import { pediatricLandingLoader, adultLandingLoader } from "./loaders/pediatricLandingLoader";
import {
  materialLoader,
  materialStaticPaths,
  materialStaticPathsEn,
  selfCheckLoader,
  selfCheckStaticPaths,
  selfCheckStaticPathsEn,
  blogLoader,
  teamLoader,
  qaLoader,
  clinicalCasesLoader,
  travelNotesLoader,
  videoCasesLoader,
} from "./loaders/publicContentLoader";

const diseaseStaticPathsEn = async () => (await diseaseStaticPaths()).map((p) => `/en${p}`);
import { RouteErrorBoundary } from "./components/RouteErrorBoundary";

// ---------------------------------------------------------------------------
// Хелпер: ленивая загрузка страницы с `default` экспортом для vite-react-ssg.
// Формат `{ Component }` совместим и с SSG prerender, и с клиентским SPA.
// ---------------------------------------------------------------------------
const page = (loader: () => Promise<{ default: React.ComponentType<any> }>) =>
  async () => {
    const mod = await loader();
    return { Component: mod.default };
  };

// Публичные страницы — ленивые (каждая в своём чанке).
const lazyForParents = page(() => import("./pages/ForParents"));
const lazyDiseaseDetail = page(() => import("./pages/DiseaseDetailPage"));
const lazyParentsMaterialLanding = page(() => import("./pages/ParentsMaterialLanding"));
const lazyForDoctors = page(() => import("./pages/ForDoctors"));
const lazyMedia = page(() => import("./pages/Media"));
const lazyVideos = page(() => import("./pages/Videos"));
const lazyReviews = page(() => import("./pages/Reviews"));
const lazyContacts = page(() => import("./pages/Contacts"));
const lazyPediatricUrologist = page(() => import("./pages/PediatricUrologist"));
const lazyAdultUrologist = page(() => import("./pages/AdultUrologist"));
const lazyPediatricSurgeon = page(() => import("./pages/PediatricSurgeon"));
const lazyScrotalUltrasound = page(() => import("./pages/ScrotalUltrasound"));
const lazyPublications = page(() => import("./pages/Publications"));
const lazyMethodologies = page(() => import("./pages/Methodologies"));
const lazyTravelNotes = page(() => import("./pages/TravelNotes"));
const lazyMasterclasses = page(() => import("./pages/Masterclasses"));
const lazyClinicalCases = page(() => import("./pages/ClinicalCases"));
const lazyBlog = page(() => import("./pages/Blog"));
const lazyVideoCases = page(() => import("./pages/VideoCases"));
const lazyTeam = page(() => import("./pages/Team"));
const lazyQA = page(() => import("./pages/QA"));
const lazyResearch = page(() => import("./pages/Research"));
const lazyPrivacy = page(() => import("./pages/PrivacyPolicy"));
const lazyConsent = page(() => import("./pages/Consent"));
const lazyResults = page(() => import("./pages/Results"));
const lazySelfCheck = page(() => import("./pages/SelfCheck"));
const lazySelfCheckDetail = page(() => import("./pages/SelfCheckDetail"));
const lazyVideoHub = page(() => import("./pages/VideoHub"));
const lazyVideoSearch = page(() => import("./pages/VideoSearchPage"));
const lazyVideoRubric = page(() => import("./pages/VideoRubricPage"));
const lazyVideoDetail = page(() => import("./pages/VideoDetailPage"));

const Auth = lazy(() => import("./pages/Auth"));
const PatientPortal = lazy(() => import("./pages/PatientPortal"));
const Admin = lazy(() => import("./pages/Admin"));
const AdminRequests = lazy(() => import("./pages/AdminRequests"));
const AdminCertificates = lazy(() => import("./pages/AdminCertificates"));
const AdminPrescriptions = lazy(() => import("./pages/AdminPrescriptions"));
const AdminQuestions = lazy(() => import("./pages/AdminQuestions"));
const AdminOperationsJournal = lazy(() => import("./pages/AdminOperationsJournal"));
const AdminPatientVisits = lazy(() => import("./pages/AdminPatientVisits"));
const AdminPatientVisitNew = lazy(() => import("./pages/AdminPatientVisitNew"));
const AdminVisitImport = lazy(() => import("./pages/AdminVisitImport"));
const AdminPatientVisitDetail = lazy(() => import("./pages/AdminPatientVisitDetail"));
const AdminPatientVisitPrint = lazy(() => import("./pages/AdminPatientVisitPrint"));
const AdminDiseaseArticles = lazy(() => import("./pages/AdminDiseaseArticles"));
const AdminParentsMaterials = lazy(() => import("./pages/AdminParentsMaterials"));
const AdminResearchReviews = lazy(() => import("./pages/AdminResearchReviews"));
const AdminResearchReviewEditor = lazy(() => import("./pages/AdminResearchReviewEditor"));
const lazyForDoctorsResearchList = page(() => import("./pages/ForDoctorsResearchList"));
const lazyForDoctorsResearchDetail = page(() => import("./pages/ForDoctorsResearchDetail"));
const ParentsMaterialLanding = lazy(() => import("./pages/ParentsMaterialLanding"));
const AdminPatientCards = lazy(() => import("./pages/AdminPatientCards"));
const AdminConsultations = lazy(() => import("./pages/AdminConsultations"));
const AdminSelfCheck = lazy(() => import("./pages/AdminSelfCheck"));
const TreatmentPlans = lazy(() => import("./pages/TreatmentPlans"));
const TreatmentPlanEditor = lazy(() => import("./pages/TreatmentPlanEditor"));
const TreatmentPlanPrint = lazy(() => import("./pages/TreatmentPlanPrint"));
const TreatmentPlanMemo = lazy(() => import("./pages/TreatmentPlanMemo"));
const TreatmentCatalog = lazy(() => import("./pages/TreatmentCatalog"));
const TreatmentTemplates = lazy(() => import("./pages/TreatmentTemplates"));
const TreatmentTemplateEditor = lazy(() => import("./pages/TreatmentTemplateEditor"));
const AdminLabTestsCatalog = lazy(() => import("./pages/AdminLabTestsCatalog"));
const AdminRepertory = lazy(() => import("./pages/AdminRepertory"));
const AdminRepertoryByComplaint = lazy(() => import("./pages/AdminRepertoryByComplaint"));
const AdminTranslationQueue = lazy(() => import("./pages/AdminTranslationQueue"));
const AdminAcupoints = lazy(() => import("./pages/AdminAcupoints"));
const AdminAcupointsAtlas = lazy(() => import("./pages/AdminAcupointsAtlas"));
const AdminAcupunctureProtocols = lazy(() => import("./pages/AdminAcupunctureProtocols"));
const AdminAcupunctureProtocolEditor = lazy(() => import("./pages/AdminAcupunctureProtocolEditor"));
const AdminSystemSettings = lazy(() => import("./pages/AdminSystemSettings"));
const AdminLoadErrors = lazy(() => import("./pages/AdminLoadErrors"));
const AdminPrivateOrchestrator = lazy(() => import("./pages/AdminPrivateOrchestrator"));
const AdminSpellcheckDictionary = lazy(() => import("./pages/AdminSpellcheckDictionary"));
const AdminVisitTemplates = lazy(() => import("./pages/AdminVisitTemplates"));
const AdminSystemBackup = lazy(() => import("./pages/AdminSystemBackup"));
const AdminServers = lazy(() => import("./pages/AdminServers"));
const AdminMedicalReferences = lazy(() => import("./pages/AdminMedicalReferences"));
const AdminAnalytics = lazy(() => import("./pages/AdminAnalytics"));
const AdminPodcastSources = lazy(() => import("./pages/AdminPodcastSources"));
const AdminArticleOrchestrator = lazy(() => import("./pages/AdminArticleOrchestrator"));
const AdminOrchestratorMetrics = lazy(() => import("./pages/AdminOrchestratorMetrics"));
const AdminArticleImport = lazy(() => import("./pages/AdminArticleImport"));
const AdminArticleUpload = lazy(() => import("./pages/AdminArticleUpload"));
const AdminPatientDetail = lazy(() => import("./pages/AdminPatientDetail"));
const AdminPatientMetabolicMap = lazy(() => import("./pages/AdminPatientMetabolicMap"));
const AdminPatientMetabolicMapPrint = lazy(() => import("./pages/AdminPatientMetabolicMapPrint"));
const AdminMetabolicCohort = lazy(() => import("./pages/AdminMetabolicCohort"));
const ParentMetabolicMap = lazy(() => import("./pages/ParentMetabolicMap"));
const AdminPatients = lazy(() => import("./pages/AdminPatients"));
const AdminPatientNew = lazy(() =>
  import("./pages/AdminPatientForm").then((mod) => {
    const AdminPatientForm = mod.default;
    return { default: () => <AdminPatientForm mode="create" /> };
  }),
);
const AdminPatientEdit = lazy(() =>
  import("./pages/AdminPatientForm").then((mod) => {
    const AdminPatientForm = mod.default;
    return { default: () => <AdminPatientForm mode="edit" /> };
  }),
);
const TreatmentPlanCompare = lazy(() => import("./pages/TreatmentPlanCompare"));
const PublicTreatmentPlan = lazy(() => import("./pages/PublicTreatmentPlan"));
const Cabinet = lazy(() => import("./pages/Cabinet"));
const CabinetAgent = lazy(() => import("./pages/CabinetAgent"));
const CabinetVault = lazy(() => import("./pages/CabinetVault"));
const AdminVideos = lazy(() => import("./pages/AdminVideos"));
const AdminVideoEditor = lazy(() => import("./pages/AdminVideoEditor"));
const AdminVideoRubrics = lazy(() => import("./pages/AdminVideoRubrics"));
const AdminVideoOrganize = lazy(() => import("./pages/AdminVideoOrganize"));
const AdminSurgeryReferrals = lazy(() => import("./pages/AdminSurgeryReferrals"));
const AdminSurgeryReferralSettings = lazy(() => import("./pages/AdminSurgeryReferralSettings"));
const AdminSurgeryReferralPrint = lazy(() => import("./pages/AdminSurgeryReferralPrint"));
const PublicSurgeryReferral = lazy(() => import("./pages/PublicSurgeryReferral"));

const AdminVideoImport = lazy(() => import("./pages/AdminVideoImport"));

// Обёртки для синхронной установки языка до рендера контента.
const RuRoot = () => (
  <LangBoundary lang="ru">
    <RootLayout />
  </LangBoundary>
);
const EnRoot = () => (
  <LangBoundary lang="en">
    <RootLayout />
  </LangBoundary>
);

// Русские публичные роуты — пре-рендерятся для SEO.
// Index остаётся eager (LCP), остальные — lazy + entry (каждая в своём чанке).
const ruPublicChildren: RouteRecord[] = [
  { index: true, Component: Index },
  { path: "urolog-androlog-moskva", lazy: lazyAdultUrologist, entry: "src/pages/AdultUrologist.tsx", loader: adultLandingLoader },
  { path: "detskiy-khirurg-moskva", lazy: lazyPediatricSurgeon, entry: "src/pages/PediatricSurgeon.tsx", loader: adultLandingLoader },
  { path: "uzi-moshonki-moskva", lazy: lazyScrotalUltrasound, entry: "src/pages/ScrotalUltrasound.tsx", loader: adultLandingLoader },
  { path: "detskiy-urolog-androlog-moskva", lazy: lazyPediatricUrologist, entry: "src/pages/PediatricUrologist.tsx", loader: pediatricLandingLoader },
  { path: "for-parents", lazy: lazyForParents, entry: "src/pages/ForParents.tsx", loader: parentsLoader as any },
  { path: "for-parents/materials/:slug", lazy: lazyParentsMaterialLanding, entry: "src/pages/ParentsMaterialLanding.tsx", loader: materialLoader as any, getStaticPaths: materialStaticPaths },
  {
    path: "for-parents/:slug",
    lazy: lazyDiseaseDetail,
    entry: "src/pages/DiseaseDetailPage.tsx",
    loader: diseaseLoader as any,
    getStaticPaths: diseaseStaticPaths,
  },
  { path: "for-doctors", lazy: lazyForDoctors, entry: "src/pages/ForDoctors.tsx" },
  { path: "for-doctors/research", lazy: lazyForDoctorsResearchList, entry: "src/pages/ForDoctorsResearchList.tsx" },
  { path: "for-doctors/research/:slug", lazy: lazyForDoctorsResearchDetail, entry: "src/pages/ForDoctorsResearchDetail.tsx" },
  { path: "media", lazy: lazyMedia, entry: "src/pages/Media.tsx" },
  { path: "videos", lazy: lazyVideos, entry: "src/pages/Videos.tsx" },
  { path: "reviews", lazy: lazyReviews, entry: "src/pages/Reviews.tsx" },
  { path: "contacts", lazy: lazyContacts, entry: "src/pages/Contacts.tsx" },
  { path: "publications", lazy: lazyPublications, entry: "src/pages/Publications.tsx" },
  { path: "methodologies", lazy: lazyMethodologies, entry: "src/pages/Methodologies.tsx" },
  { path: "travel-notes", lazy: lazyTravelNotes, entry: "src/pages/TravelNotes.tsx", loader: travelNotesLoader as any },
  { path: "masterclasses", lazy: lazyMasterclasses, entry: "src/pages/Masterclasses.tsx" },
  { path: "clinical-cases", lazy: lazyClinicalCases, entry: "src/pages/ClinicalCases.tsx", loader: clinicalCasesLoader as any },
  { path: "blog", lazy: lazyBlog, entry: "src/pages/Blog.tsx", loader: blogLoader as any },
  { path: "video-cases", lazy: lazyVideoCases, entry: "src/pages/VideoCases.tsx", loader: videoCasesLoader as any },
  { path: "team", lazy: lazyTeam, entry: "src/pages/Team.tsx", loader: teamLoader as any },
  { path: "qa", lazy: lazyQA, entry: "src/pages/QA.tsx", loader: qaLoader as any },
  { path: "research", lazy: lazyResearch, entry: "src/pages/Research.tsx" },
  { path: "privacy-policy", lazy: lazyPrivacy, entry: "src/pages/PrivacyPolicy.tsx" },
  { path: "consent", lazy: lazyConsent, entry: "src/pages/Consent.tsx" },
  { path: "results", lazy: lazyResults, entry: "src/pages/Results.tsx" },
  { path: "self-check", lazy: lazySelfCheck, entry: "src/pages/SelfCheck.tsx" },
  { path: "self-check/:slug", lazy: lazySelfCheckDetail, entry: "src/pages/SelfCheckDetail.tsx", loader: selfCheckLoader as any, getStaticPaths: selfCheckStaticPaths },
  { path: "video", lazy: lazyVideoHub, entry: "src/pages/VideoHub.tsx" },
  { path: "video/search", lazy: lazyVideoSearch, entry: "src/pages/VideoSearchPage.tsx" },
  { path: "video/rubric/:slug", lazy: lazyVideoRubric, entry: "src/pages/VideoRubricPage.tsx" },
  { path: "video/:slug", lazy: lazyVideoDetail, entry: "src/pages/VideoDetailPage.tsx" },
];

// Английские роуты — тоже пре-рендерятся (с теми же loaders и getStaticPaths).
// Непереведённые EN-страницы получают noindex в PageMeta (src/lib/englishSeo.ts).
const enPublicChildren: RouteRecord[] = [
  { index: true, Component: Index, entry: "src/pages/Index.tsx" },
  { path: "for-parents", lazy: lazyForParents, entry: "src/pages/ForParents.tsx", loader: parentsLoader as any },
  { path: "for-parents/materials/:slug", lazy: lazyParentsMaterialLanding, entry: "src/pages/ParentsMaterialLanding.tsx", loader: materialLoader as any, getStaticPaths: materialStaticPathsEn },
  { path: "for-parents/:slug", lazy: lazyDiseaseDetail, entry: "src/pages/DiseaseDetailPage.tsx", loader: diseaseLoader as any, getStaticPaths: diseaseStaticPathsEn },
  { path: "for-doctors", lazy: lazyForDoctors, entry: "src/pages/ForDoctors.tsx" },
  { path: "for-doctors/research", lazy: lazyForDoctorsResearchList, entry: "src/pages/ForDoctorsResearchList.tsx" },
  { path: "for-doctors/research/:slug", lazy: lazyForDoctorsResearchDetail, entry: "src/pages/ForDoctorsResearchDetail.tsx" },
  { path: "media", lazy: lazyMedia, entry: "src/pages/Media.tsx" },
  { path: "videos", lazy: lazyVideos, entry: "src/pages/Videos.tsx" },
  { path: "reviews", lazy: lazyReviews, entry: "src/pages/Reviews.tsx" },
  { path: "contacts", lazy: lazyContacts, entry: "src/pages/Contacts.tsx" },
  { path: "publications", lazy: lazyPublications, entry: "src/pages/Publications.tsx" },
  { path: "methodologies", lazy: lazyMethodologies, entry: "src/pages/Methodologies.tsx" },
  { path: "travel-notes", lazy: lazyTravelNotes, entry: "src/pages/TravelNotes.tsx", loader: travelNotesLoader as any },
  { path: "masterclasses", lazy: lazyMasterclasses, entry: "src/pages/Masterclasses.tsx" },
  { path: "clinical-cases", lazy: lazyClinicalCases, entry: "src/pages/ClinicalCases.tsx", loader: clinicalCasesLoader as any },
  { path: "blog", lazy: lazyBlog, entry: "src/pages/Blog.tsx", loader: blogLoader as any },
  { path: "video-cases", lazy: lazyVideoCases, entry: "src/pages/VideoCases.tsx", loader: videoCasesLoader as any },
  { path: "team", lazy: lazyTeam, entry: "src/pages/Team.tsx", loader: teamLoader as any },
  { path: "qa", lazy: lazyQA, entry: "src/pages/QA.tsx", loader: qaLoader as any },
  { path: "research", lazy: lazyResearch, entry: "src/pages/Research.tsx" },
  { path: "privacy-policy", lazy: lazyPrivacy, entry: "src/pages/PrivacyPolicy.tsx" },
  { path: "consent", lazy: lazyConsent, entry: "src/pages/Consent.tsx" },
  { path: "results", lazy: lazyResults, entry: "src/pages/Results.tsx" },
  { path: "self-check", lazy: lazySelfCheck, entry: "src/pages/SelfCheck.tsx" },
  { path: "self-check/:slug", lazy: lazySelfCheckDetail, entry: "src/pages/SelfCheckDetail.tsx", loader: selfCheckLoader as any, getStaticPaths: selfCheckStaticPathsEn },
  { path: "video", lazy: lazyVideoHub, entry: "src/pages/VideoHub.tsx" },
  { path: "video/search", lazy: lazyVideoSearch, entry: "src/pages/VideoSearchPage.tsx" },
  { path: "video/rubric/:slug", lazy: lazyVideoRubric, entry: "src/pages/VideoRubricPage.tsx" },
  { path: "video/:slug", lazy: lazyVideoDetail, entry: "src/pages/VideoDetailPage.tsx" },
];

export const routes: RouteRecord[] = [
  {
    path: "/",
    element: <RuRoot />,
    errorElement: <RouteErrorBoundary />,
    children: [
      ...ruPublicChildren,

      // --- Приватные / служебные роуты: исключены из SSG ---
      { path: "auth", Component: Auth, entry: "src/pages/Auth.tsx" },
      {
        path: ".lovable/oauth/consent",
        lazy: page(() => import("./pages/OAuthConsent")),
        entry: "src/pages/OAuthConsent.tsx",
      },
      { path: "portal", Component: PatientPortal, entry: "src/pages/PatientPortal.tsx" },
      { path: "admin", Component: Admin, entry: "src/pages/Admin.tsx" },
      { path: "admin/requests", Component: AdminRequests, entry: "src/pages/AdminRequests.tsx" },
      { path: "admin/certificates", Component: AdminCertificates, entry: "src/pages/AdminCertificates.tsx" },
      { path: "admin/prescriptions", Component: AdminPrescriptions, entry: "src/pages/AdminPrescriptions.tsx" },
      { path: "admin/questions", Component: AdminQuestions, entry: "src/pages/AdminQuestions.tsx" },
      { path: "admin/operations-journal", Component: AdminOperationsJournal, entry: "src/pages/AdminOperationsJournal.tsx" },
      { path: "admin/visits", Component: AdminPatientVisits, entry: "src/pages/AdminPatientVisits.tsx" },
      { path: "admin/visits/new", Component: AdminPatientVisitNew, entry: "src/pages/AdminPatientVisitNew.tsx" },
      { path: "admin/visits/import", Component: AdminVisitImport, entry: "src/pages/AdminVisitImport.tsx" },
      { path: "admin/visits/:id", Component: AdminPatientVisitDetail, entry: "src/pages/AdminPatientVisitDetail.tsx" },
      { path: "admin/visits/:id/print", Component: AdminPatientVisitPrint, entry: "src/pages/AdminPatientVisitPrint.tsx" },
      { path: "admin/visit-templates", Component: AdminVisitTemplates, entry: "src/pages/AdminVisitTemplates.tsx" },
      { path: "admin/disease-articles", Component: AdminDiseaseArticles, entry: "src/pages/AdminDiseaseArticles.tsx" },
      { path: "admin/parents-materials", Component: AdminParentsMaterials, entry: "src/pages/AdminParentsMaterials.tsx" },
      { path: "admin/research-reviews", Component: AdminResearchReviews, entry: "src/pages/AdminResearchReviews.tsx" },
      { path: "admin/research-reviews/:id", Component: AdminResearchReviewEditor, entry: "src/pages/AdminResearchReviewEditor.tsx" },
      { path: "admin/patient-cards", Component: AdminPatientCards, entry: "src/pages/AdminPatientCards.tsx" },
      { path: "admin/consultations", Component: AdminConsultations, entry: "src/pages/AdminConsultations.tsx" },
      { path: "admin/self-check", Component: AdminSelfCheck, entry: "src/pages/AdminSelfCheck.tsx" },
      { path: "admin/treatment-plans", Component: TreatmentPlans, entry: "src/pages/TreatmentPlans.tsx" },
      { path: "admin/treatment-plans/new", Component: TreatmentPlanEditor, entry: "src/pages/TreatmentPlanEditor.tsx" },
      { path: "admin/treatment-plans/:id", Component: TreatmentPlanEditor, entry: "src/pages/TreatmentPlanEditor.tsx" },
      { path: "admin/treatment-plans/:id/print", Component: TreatmentPlanPrint, entry: "src/pages/TreatmentPlanPrint.tsx" },
      { path: "admin/treatment-plans/:id/memo", Component: TreatmentPlanMemo, entry: "src/pages/TreatmentPlanMemo.tsx" },
      { path: "admin/treatment-catalog", Component: TreatmentCatalog, entry: "src/pages/TreatmentCatalog.tsx" },
      { path: "admin/lab-tests-catalog", Component: AdminLabTestsCatalog, entry: "src/pages/AdminLabTestsCatalog.tsx" },
      { path: "admin/repertory", Component: AdminRepertory, entry: "src/pages/AdminRepertory.tsx" },
      { path: "admin/repertory/by-complaint", Component: AdminRepertoryByComplaint, entry: "src/pages/AdminRepertoryByComplaint.tsx" },
      { path: "admin/translation-queue", Component: AdminTranslationQueue, entry: "src/pages/AdminTranslationQueue.tsx" },
      { path: "admin/acupoints", Component: AdminAcupoints, entry: "src/pages/AdminAcupoints.tsx" },
      { path: "admin/acupoints/atlas", Component: AdminAcupointsAtlas, entry: "src/pages/AdminAcupointsAtlas.tsx" },
      { path: "admin/acupoints/:who_code", Component: AdminAcupoints, entry: "src/pages/AdminAcupoints.tsx" },
      { path: "admin/acupuncture-protocols", Component: AdminAcupunctureProtocols, entry: "src/pages/AdminAcupunctureProtocols.tsx" },
      { path: "admin/acupuncture-protocols/:id", Component: AdminAcupunctureProtocolEditor, entry: "src/pages/AdminAcupunctureProtocolEditor.tsx" },
      { path: "admin/treatment-templates", Component: TreatmentTemplates, entry: "src/pages/TreatmentTemplates.tsx" },
      { path: "admin/treatment-templates/new", Component: TreatmentTemplateEditor, entry: "src/pages/TreatmentTemplateEditor.tsx" },
      { path: "admin/treatment-templates/:id", Component: TreatmentTemplateEditor, entry: "src/pages/TreatmentTemplateEditor.tsx" },
      { path: "admin/system-settings", Component: AdminSystemSettings, entry: "src/pages/AdminSystemSettings.tsx" },
      { path: "admin/load-errors", Component: AdminLoadErrors, entry: "src/pages/AdminLoadErrors.tsx" },
      { path: "admin/private-orchestrator", Component: AdminPrivateOrchestrator, entry: "src/pages/AdminPrivateOrchestrator.tsx" },
      { path: "admin/spellcheck-dictionary", Component: AdminSpellcheckDictionary, entry: "src/pages/AdminSpellcheckDictionary.tsx" },
      { path: "admin/medical-references", Component: AdminMedicalReferences, entry: "src/pages/AdminMedicalReferences.tsx" },
      { path: "admin/system-backup", Component: AdminSystemBackup, entry: "src/pages/AdminSystemBackup.tsx" },
      { path: "admin/servers", Component: AdminServers, entry: "src/pages/AdminServers.tsx" },
      { path: "admin/analytics", Component: AdminAnalytics, entry: "src/pages/AdminAnalytics.tsx" },
      { path: "admin/podcast-sources", Component: AdminPodcastSources, entry: "src/pages/AdminPodcastSources.tsx" },
      { path: "admin/article-orchestrator", Component: AdminArticleOrchestrator, entry: "src/pages/AdminArticleOrchestrator.tsx" },
      { path: "admin/orchestrator-metrics", Component: AdminOrchestratorMetrics, entry: "src/pages/AdminOrchestratorMetrics.tsx" },
      { path: "admin/article-import", Component: AdminArticleImport, entry: "src/pages/AdminArticleImport.tsx" },
      { path: "admin/article-upload", Component: AdminArticleUpload, entry: "src/pages/AdminArticleUpload.tsx" },
      { path: "admin/patients", Component: AdminPatients, entry: "src/pages/AdminPatients.tsx" },
      { path: "admin/patients/new", Component: AdminPatientNew, entry: "src/pages/AdminPatientForm.tsx" },
      { path: "admin/patients/:id/edit", Component: AdminPatientEdit, entry: "src/pages/AdminPatientForm.tsx" },
      { path: "admin/patients/:id", Component: AdminPatientDetail, entry: "src/pages/AdminPatientDetail.tsx" },
      { path: "admin/patients/:id/metabolic-map", Component: AdminPatientMetabolicMap, entry: "src/pages/AdminPatientMetabolicMap.tsx" },
      { path: "admin/patients/:id/metabolic-map/print", Component: AdminPatientMetabolicMapPrint, entry: "src/pages/AdminPatientMetabolicMapPrint.tsx" },
      { path: "admin/research/metabolic-cohort", Component: AdminMetabolicCohort, entry: "src/pages/AdminMetabolicCohort.tsx" },
      { path: "parent/patients/:id/metabolic-map", Component: ParentMetabolicMap, entry: "src/pages/ParentMetabolicMap.tsx" },
      { path: "admin/treatment-plans/compare", Component: TreatmentPlanCompare, entry: "src/pages/TreatmentPlanCompare.tsx" },
      { path: "p/:hash", Component: PublicTreatmentPlan, entry: "src/pages/PublicTreatmentPlan.tsx" },
      { path: "cabinet", Component: Cabinet, entry: "src/pages/Cabinet.tsx" },
      { path: "cabinet/agent", Component: CabinetAgent, entry: "src/pages/CabinetAgent.tsx" },
     { path: "cabinet/vault", Component: CabinetVault, entry: "src/pages/CabinetVault.tsx" },
      { path: "admin/videos", Component: AdminVideos, entry: "src/pages/AdminVideos.tsx" },
      { path: "admin/videos/new", Component: AdminVideoEditor, entry: "src/pages/AdminVideoEditor.tsx" },
      { path: "admin/videos/import", Component: AdminVideoImport, entry: "src/pages/AdminVideoImport.tsx" },
      { path: "admin/videos/:id", Component: AdminVideoEditor, entry: "src/pages/AdminVideoEditor.tsx" },
      { path: "admin/video-rubrics", Component: AdminVideoRubrics, entry: "src/pages/AdminVideoRubrics.tsx" },
      { path: "admin/videos/organize", Component: AdminVideoOrganize, entry: "src/pages/AdminVideoOrganize.tsx" },
      { path: "admin/surgery-referrals", Component: AdminSurgeryReferrals, entry: "src/pages/AdminSurgeryReferrals.tsx" },
      { path: "admin/surgery-referrals/settings", Component: AdminSurgeryReferralSettings, entry: "src/pages/AdminSurgeryReferralSettings.tsx" },
      { path: "admin/surgery-referrals/:id/print", Component: AdminSurgeryReferralPrint, entry: "src/pages/AdminSurgeryReferralPrint.tsx" },
      { path: "s/:hash", Component: PublicSurgeryReferral, entry: "src/pages/PublicSurgeryReferral.tsx" },


      { path: "*", Component: NotFound },
    ],
  },
  {
    path: "/en",
    element: <EnRoot />,
    errorElement: <RouteErrorBoundary />,
    children: [
      ...enPublicChildren,
      { path: "*", Component: NotFound, entry: "src/pages/NotFound.tsx" },
    ],
  },
];

export default routes;

import { useTranslation } from "react-i18next";
import { localizePublicLink } from "@/lib/englishSeo";
import { Link, useLocation } from "react-router-dom";
import {
  Home,
  User,
  Stethoscope,
  Users,
  GraduationCap,
  Tv,
  Video,
  Clapperboard,
  Star,
  ClipboardCheck,
  Phone,
  ChevronLeft,
  BookOpen,
  Microscope,
  Camera,
  ClipboardList,
  Heart,
} from "lucide-react";

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarFooter,
  useSidebar,
} from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";

const mainNavItems = [
  { title: "sidebar.home", url: "/", icon: Home },
  { title: "sidebar.about", url: "/#about", icon: User },
  { title: "sidebar.consultations", url: "/#consultations", icon: Stethoscope },
  { title: "sidebar.methods", url: "/methodologies", icon: Microscope },
];

const pageNavItems = [
  { title: "sidebar.team", url: "/team", icon: Users },
  { title: "sidebar.forParents", url: "/for-parents", icon: Heart },
  { title: "sidebar.forDoctors", url: "/for-doctors", icon: GraduationCap },
  { title: "sidebar.media", url: "/media", icon: Tv },
  { title: "sidebar.videos", url: "/videos", icon: Video },
  { title: "sidebar.videoLibrary", url: "/video", icon: Video },
  { title: "sidebar.videoCases", url: "/video-cases", icon: Clapperboard },
  { title: "sidebar.publications", url: "/publications", icon: BookOpen },
  { title: "sidebar.clinicalCases", url: "/clinical-cases", icon: ClipboardList },
  { title: "sidebar.research", url: "/research", icon: Microscope },
  { title: "sidebar.travelNotes", url: "/travel-notes", icon: Camera },
  { title: "sidebar.masterclasses", url: "/masterclasses", icon: GraduationCap },
  { title: "sidebar.blog", url: "/blog", icon: BookOpen },
  { title: "sidebar.selfCheck", url: "/self-check", icon: ClipboardCheck },
  { title: "sidebar.reviews", url: "/reviews", icon: Star },
  { title: "sidebar.contacts", url: "/contacts", icon: Phone },
];

export function AppSidebar() {
  const location = useLocation();
  const { t, i18n } = useTranslation();
  const homePath = i18n.language === "en" ? "/en/" : "/";
  const localize = (url: string) => localizePublicLink(url, i18n.language);
  const { toggleSidebar, state } = useSidebar();
  const isCollapsed = state === "collapsed";

  const isActive = (url: string) => {
    if (url === homePath) {
      return location.pathname === homePath;
    }
    if (url.startsWith(`${homePath}#`)) {
      return location.pathname === homePath && location.hash === url.slice(homePath.length);
    }
    return location.pathname === url;
  };

  const handleNavClick = (url: string) => {
    if (url.startsWith(`${homePath}#`)) {
      const hash = url.slice(homePath.length);
      if (location.pathname === homePath) {
        const element = document.querySelector(hash);
        if (element) {
          element.scrollIntoView({ behavior: "smooth" });
        }
      }
    }
  };

  return (
    <Sidebar collapsible="offcanvas" className="border-r border-border z-50">
      <SidebarHeader className="p-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-primary flex items-center justify-center text-primary-foreground font-bold text-lg flex-shrink-0">
            {t("sidebar.initials")}
          </div>
          {!isCollapsed && (
            <div className="overflow-hidden">
              <p className="font-semibold text-foreground text-sm truncate">{t("sidebar.name")}</p>
              <p className="text-xs text-muted-foreground truncate">{t("sidebar.subtitle")}</p>
            </div>
          )}
        </div>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>{t("sidebar.navigation")}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {mainNavItems.map((item) => (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton
                    asChild
                    isActive={isActive(localize(item.url))}
                    tooltip={t(item.title)}
                  >
                    <Link
                      to={localize(item.url)}
                      onClick={() => handleNavClick(localize(item.url))}
                    >
                      <item.icon className="w-4 h-4" />
                      <span>{t(item.title)}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>{t("sidebar.sections")}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {pageNavItems.map((item) => (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton
                    asChild
                    isActive={isActive(localize(item.url))}
                    tooltip={t(item.title)}
                  >
                    <Link to={localize(item.url)}>
                      <item.icon className="w-4 h-4" />
                      <span>{t(item.title)}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="p-2">
        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start gap-2"
          onClick={toggleSidebar}
        >
          <ChevronLeft className={`w-4 h-4 transition-transform ${isCollapsed ? "rotate-180" : ""}`} />
          {!isCollapsed && <span>{t("sidebar.collapse")}</span>}
        </Button>
      </SidebarFooter>
    </Sidebar>
  );
}

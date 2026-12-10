import { useState } from "react";
import { Link, useLoaderData } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Plus, ArrowLeft } from "lucide-react";
import { TeamMemberCard } from "@/components/team/TeamMemberCard";
import { TeamMemberForm } from "@/components/team/TeamMemberForm";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import PageMeta from "@/components/PageMeta";
import JsonLd from "@/components/JsonLd";
import { reportLoadError } from "@/lib/reportLoadError";

interface TeamMember {
  id: string;
  full_name: string;
  experience_years: number;
  specialties: string[];
  mission: string;
  description: string;
  conditions: string;
  professor_opinion: string;
  photo_path: string | null;
  sort_order: number;
  is_published: boolean;
}

export default function Team() {
  const { isAdmin } = useAuth();
  const { toast } = useToast();
  const { i18n } = useTranslation();
  const isEn = i18n.language === "en";
  const queryClient = useQueryClient();
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<TeamMember | null>(null);

  const teamLoaderData = useLoaderData() as { members?: TeamMember[] | null } | undefined;
  const loaderMembers = teamLoaderData?.members ?? undefined;
  const { data: queryMembers, isLoading: membersLoading } = useQuery({
    queryKey: ["team-members"],
    queryFn: async () => {
      const { data, error } = await supabase.from("team_members").select("*").order("sort_order", { ascending: true });
      if (error) throw error;
      return data as TeamMember[];
    },
  });
  const members: TeamMember[] = queryMembers ?? loaderMembers ?? [];
  const isLoading = membersLoading && !loaderMembers;

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const member = members.find((m) => m.id === id);
      if (member?.photo_path) await supabase.storage.from("team-photos").remove([member.photo_path]);
      const { error } = await supabase.from("team_members").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["team-members"] }); toast({ title: isEn ? "Specialist deleted" : "Специалист удалён" }); },
    onError: () => { toast({ title: isEn ? "Delete error" : "Ошибка удаления", variant: "destructive" }); },
  });

  const moveMutation = useMutation({
    mutationFn: async ({ id, direction }: { id: string; direction: "up" | "down" }) => {
      const currentIndex = members.findIndex((m) => m.id === id);
      const swapIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
      if (swapIndex < 0 || swapIndex >= members.length) return;
      const current = members[currentIndex];
      const swap = members[swapIndex];
      const { error: loadErr1 } = await supabase.from("team_members").update({ sort_order: swap.sort_order }).eq("id", current.id);
      if (loadErr1) reportLoadError("team_members", loadErr1, { write: true });
      const { error: loadErr2 } = await supabase.from("team_members").update({ sort_order: current.sort_order }).eq("id", swap.id);
      if (loadErr2) reportLoadError("team_members", loadErr2, { write: true });
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["team-members"] }); },
  });

  const handleEdit = (member: TeamMember) => { setEditingMember(member); setIsFormOpen(true); };
  const handleCloseForm = () => { setIsFormOpen(false); setEditingMember(null); };

  return (
    <div className="min-h-screen bg-background">
      <PageMeta
        title={isEn ? "Professor Tarusin's Team" : "Команда профессора Тарусина Д.И."}
        description={isEn ? "Doctors and specialists on Professor Tarusin's team — andrologists, urologists, and surgeons with extensive experience." : "Врачи и специалисты команды профессора Тарусина — андрологи, урологи и хирурги с многолетним опытом."}
        path="/team"
      />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: isEn ? "Professor Tarusin's Team" : "Команда профессора Тарусина Д.И.",
          url: "https://tarusin.pro/team/",
          numberOfItems: members.length,
          itemListElement: members.map((member, index) => ({
            "@type": "ListItem",
            position: index + 1,
            item: {
              "@type": "Physician",
              name: member.full_name,
              description: member.description || member.mission || undefined,
              medicalSpecialty: (member.specialties || []).map((s) => ({
                "@type": "MedicalSpecialty",
                name: s,
              })),
              worksFor: {
                "@type": "Organization",
                name: isEn ? "Prof. Tarusin's Team" : "Команда профессора Тарусина Д.И.",
                url: "https://tarusin.pro/",
              },
            },
          })),
        }}
      />
      <div className="container mx-auto px-4 py-12">
        {isAdmin && (
          <Link to="/admin" className="inline-flex items-center gap-2 text-muted-foreground hover:text-foreground mb-6 transition-colors">
            <ArrowLeft className="w-4 h-4" />
            {isEn ? "Admin Panel" : "К панели администратора"}
          </Link>
        )}
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-3xl md:text-4xl font-bold text-foreground">
              {isEn ? "My Team" : "Моя команда"}
            </h1>
            <p className="text-muted-foreground mt-2">
              {isEn ? "Professionals I work with. Absolute trust. Crystal-clear honesty" : "Профессионалы, с которыми я работаю. Абсолютное доверие. Кристальная честность"}
            </p>
          </div>
          {isAdmin && (
            <Button onClick={() => setIsFormOpen(true)} className="gap-2">
              <Plus className="w-4 h-4" />
              {isEn ? "Add Specialist" : "Добавить специалиста"}
            </Button>
          )}
        </div>

        {isLoading ? (
          <div className="text-center py-12 text-muted-foreground">{isEn ? "Loading..." : "Загрузка..."}</div>
        ) : members.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">{isEn ? "No specialists added yet" : "Специалисты пока не добавлены"}</div>
        ) : (
          <div className="space-y-0">
            {members.map((member, index) => (
              <TeamMemberCard
                key={member.id}
                member={member}
                isAdmin={isAdmin}
                isFirst={index === 0}
                isLast={index === members.length - 1}
                onEdit={() => handleEdit(member)}
                onDelete={() => deleteMutation.mutate(member.id)}
                onMoveUp={() => moveMutation.mutate({ id: member.id, direction: "up" })}
                onMoveDown={() => moveMutation.mutate({ id: member.id, direction: "down" })}
              />
            ))}
          </div>
        )}
      </div>

      <Dialog open={isFormOpen} onOpenChange={handleCloseForm}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingMember ? (isEn ? "Edit Specialist" : "Редактировать специалиста") : (isEn ? "Add Specialist" : "Добавить специалиста")}
            </DialogTitle>
          </DialogHeader>
          <TeamMemberForm member={editingMember} onSuccess={handleCloseForm} nextSortOrder={members.length > 0 ? Math.max(...members.map((m) => m.sort_order)) + 1 : 0} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

import { Card } from "@/components/ui/card";
import { Phone, FileText, Stethoscope, ClipboardCheck, Scissors, HeartPulse, CalendarCheck } from "lucide-react";
import { useTranslation } from "react-i18next";

const stepIcons = [Phone, FileText, Stethoscope, ClipboardCheck, Scissors, HeartPulse, CalendarCheck];

const PatientJourney = () => {
  const { t } = useTranslation();
  const steps = t("journey.steps", { returnObjects: true }) as { title: string; description: string; detail: string }[];

  return (
    <section className="py-16 md:py-24 bg-background">
      <div className="container mx-auto px-4">
        <div className="text-center mb-12">
          <h2 className="text-3xl md:text-4xl font-bold text-foreground mb-4">{t("journey.title")}</h2>
          <p className="text-lg text-muted-foreground max-w-2xl mx-auto">{t("journey.subtitle")}</p>
        </div>

        <div className="max-w-4xl mx-auto relative">
          <div className="absolute left-6 md:left-1/2 top-0 bottom-0 w-0.5 bg-border md:-translate-x-px hidden sm:block" />
          <div className="space-y-6 sm:space-y-8">
            {steps.map((step, i) => {
              const Icon = stepIcons[i];
              const isLeft = i % 2 === 0;
              return (
                <div key={i} className={`relative flex items-start gap-4 sm:gap-0 ${isLeft ? "sm:flex-row" : "sm:flex-row-reverse"}`}>
                  {/* Hidden center dot for timeline continuity */}
                  <div className="hidden sm:block sm:absolute sm:left-1/2 sm:-translate-x-1/2 w-3 h-3 rounded-full bg-primary z-10 mt-4" />
                  <div className={`flex-1 sm:w-[calc(50%-1.5rem)] ${isLeft ? "sm:pr-6" : "sm:pl-6"}`}>
                    <Card className="p-4 border-border hover:shadow-md transition-shadow">
                      <div className={`flex items-center gap-3 mb-2 ${isLeft ? "sm:flex-row-reverse" : ""}`}>
                        <div className="w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-md flex-shrink-0">
                          <Icon className="w-5 h-5" />
                        </div>
                        <div className={`flex-1 ${isLeft ? "sm:text-right" : ""}`}>
                          <span className="text-xs font-medium text-primary">{t("journey.step", { n: i + 1 })}</span>
                          <h3 className="font-semibold text-foreground">{step.title}</h3>
                        </div>
                      </div>
                      <p className={`text-sm text-muted-foreground mb-2 ${isLeft ? "sm:text-right" : ""}`}>{step.description}</p>
                      <p className={`text-xs text-primary font-medium ${isLeft ? "sm:text-right" : ""}`}>{step.detail}</p>
                    </Card>
                  </div>
                  <div className="hidden sm:block sm:w-[calc(50%-1.5rem)]" />
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
};

export default PatientJourney;

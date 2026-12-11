import { IconBandage, IconCapsule, IconDroplet, IconEye, IconLungs, IconMedicineSyrup, IconPackage, IconPill, IconVaccine } from "@tabler/icons-react";

// A small tile that says what kind of medicine a row is about, read from the Finnish dosage form in Fimea's register.
// It is a signpost for the eye when scanning a list, not an illustration: the name next to it carries the meaning.
const FORMS: [RegExp, typeof IconPill][] = [
  [/kapseli/, IconCapsule],
  [/tabletti|rae|pastilli|purukumi/, IconPill],
  [/injektio|infuusio|ruisku|kynä/, IconVaccine],
  [/inhalaatio|sumute|suihke/, IconLungs],
  [/silmä/, IconEye],
  [/tipat|liuos|suspensio|siirappi|mikstuura/, IconMedicineSyrup],
  [/voide|geeli|emulsio|laastari|shampoo|puuteri/, IconBandage],
  [/peräpuikko|emätin/, IconDroplet],
];

export function MedGlyph({ form, size = 36 }: { form: string | null; size?: number }) {
  const f = (form ?? "").toLowerCase();
  const Icon = FORMS.find(([re]) => re.test(f))?.[1] ?? IconPackage;
  return (
    <span aria-hidden="true" className="flex shrink-0 items-center justify-center rounded-[10px] bg-raise-2 text-ink-2" style={{ width: size, height: size }}>
      <Icon size={Math.round(size * 0.56)} stroke={1.7} />
    </span>
  );
}

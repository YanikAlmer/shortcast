import { setCountry } from "@/app/actions";
import { COUNTRIES, type Country } from "@/lib/country";

/**
 * The pharmacy's country on the account page: one form, one submit button per country, so it works before the
 * page's script has loaded. The current one is aria-pressed (.seg paints it white), not marked by colour alone.
 * Nothing is pressed while the country is not chosen yet. The 44 px height is inline: .seg is unlayered CSS (38 px on a
 * mouse) and would beat a Tailwind min-h-11.
 */
export function CountrySwitch({ current, labels }: { current: Country | null; labels: Record<Country, string> }) {
  return (
    <form action={setCountry} className="seg">
      {COUNTRIES.map((c) => (
        <button key={c} name="country" value={c} aria-pressed={c === current} style={{ minHeight: 44 }}>{labels[c]}</button>
      ))}
    </form>
  );
}

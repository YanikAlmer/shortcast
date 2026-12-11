import { IconCheck, IconLanguage } from "@tabler/icons-react";
import { setLanguage } from "@/app/actions";
import { Menu } from "@/components/shell/menu";
import { DICTS, LANGS, LANG_NAMES } from "@/lib/i18n";
import { getLang } from "@/lib/session";

/**
 * The language switch: a small menu with the four languages, each in its own words. Choosing one stores it in a
 * cookie (setLanguage) and the page renders again in it; without a choice the browser's language decides. Each row
 * is a submit button of one form, so it also works before the page's script has loaded. The list stands on a solid
 * surface, not .panel: on the public pages .panel is see-through glass, and the names must read over the painting.
 * --surface exists only inside the app, so the public pages get the app's dark surface colour. On a phone the
 * button is the icon alone: the landing's capsule has no room for the code beside "Sign in".
 */
export async function LangSwitch({ className = "" }: { className?: string }) {
  const lang = await getLang();
  const label = DICTS[lang].site.account.language;
  return (
    <Menu className="relative shrink-0">
      <summary aria-label={`${label}: ${LANG_NAMES[lang]}`} title={label} className={`inline-flex cursor-pointer list-none items-center gap-1.5 ${className}`}>
        <IconLanguage size={18} aria-hidden="true" /><span aria-hidden="true" className="hidden uppercase sm:inline">{lang}</span>
      </summary>
      <form action={setLanguage}
        className="absolute top-[calc(100%+8px)] right-0 z-50 w-44 rounded-[14px] bg-[var(--surface,#101833)] p-2 text-sm font-normal shadow-[0_12px_32px_-12px_rgba(3,6,20,.5),inset_0_0_0_1px_var(--line)]">
        {LANGS.map((l) => (
          <button key={l} name="lang" value={l} lang={l} data-menu-close="" aria-current={l === lang ? "true" : undefined}
            className={`flex min-h-11 w-full cursor-pointer items-center justify-between gap-2.5 rounded-[10px] px-2.5 text-left hover:bg-raise-2 hover:text-ink ${l === lang ? "font-semibold text-ink" : "text-ink-2"}`}>
            {LANG_NAMES[l]}{l === lang && <IconCheck size={17} aria-hidden="true" />}
          </button>
        ))}
      </form>
    </Menu>
  );
}

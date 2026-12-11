"""The four fixed patient scripts, by key: the body sentences of web/lib/comms/scripts.ts (EN_DEFS, DE_DEFS).

The resolver never writes to a patient. A plan carries a script KEY; this copy exists only so the command
line can show the pharmacist which text that key stands for. resolver/tests/test_scripts.py fails when a
sentence here is no longer word for word in scripts.ts. The German texts are a draft there too (a pharmacist
and a native speaker must check them).
"""
BODY = {
    "en": {
        "set_aside": "Your regular prescription may be hard to get in the coming weeks, so we've set your next pack aside.",
        "solution_ready": "Your regular prescription is affected by a shortage. Our pharmacist has a solution ready and would like to go through it with you.",
        "see_doctor": "Your regular prescription is affected by a longer shortage. Please book an appointment with your doctor to discuss a new prescription. We've prepared a note for your doctor with the official information, and you can pick it up at the pharmacy.",
        "back_in_stock": "Good news: your regular prescription is back in stock, and yours is waiting.",
    },
    "de": {
        "set_aside": "Ihr Dauermedikament ist in den kommenden Wochen vielleicht schwer erhältlich, deshalb haben wir Ihre nächste Packung für Sie zurückgelegt.",
        "solution_ready": "Ihr Dauermedikament ist von einem Lieferengpass betroffen. Unsere Apothekerin oder unser Apotheker hat eine Lösung bereit und möchte sie mit Ihnen besprechen.",
        "see_doctor": "Ihr Dauermedikament ist von einem längeren Lieferengpass betroffen. Bitte vereinbaren Sie einen Termin bei Ihrer Ärztin oder Ihrem Arzt, um ein neues Rezept zu besprechen. Wir haben für Ihre Ärztin oder Ihren Arzt eine Notiz mit den offiziellen Informationen vorbereitet, und Sie können sie in der Apotheke abholen.",
        "back_in_stock": "Gute Nachricht: Ihr Dauermedikament ist wieder an Lager, und Ihre Packung liegt für Sie bereit.",
    },
}

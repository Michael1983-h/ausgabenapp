
const kategorien = [
    ["🩺", "Ärzte"],
    ["📚", "Ausbildung/Bücher"],
    ["👕", "Bekleidung"],
    ["🏪", "EbbeundMut"],
    ["🏋️", "Entertainment & Sport"],
    ["🎁", "Geschenke"],
    ["💇", "Kosmetik/Friseur"],
    ["🛒", "Lebensmittel/…"],
    ["🪴", "Möbel/Garten/…"],
    ["💊", "Nahrungsergänzung"],
    ["🧹", "Reinigungskraft"],
    ["📦", "Sonstiges"],
    ["🚗", "Transport"],
    ["✈️", "Urlaub"]
];

let ausgewaehlteKategorie = "";
let buchungen = [];

const dialog = document.getElementById("buchungsdialog");
const formular = document.getElementById("buchungsformular");

function heute() {
    return new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Europe/Vienna",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date());
}

function euro(betrag) {
    return new Intl.NumberFormat("de-AT", {
        style: "currency",
        currency: "EUR"
    }).format(betrag / 100);
}

function kategorienAnzeigen() {
    const grid = document.getElementById("kategorien");
    grid.replaceChildren();

    kategorien.forEach(([symbol, name]) => {
        const button = document.createElement("button");
        const icon = document.createElement("span");

        icon.className = "symbol";
        icon.textContent = symbol;

        button.append(icon, name);
        button.onclick = () => buchungOeffnen(name);

        grid.appendChild(button);
    });
}

function buchungOeffnen(kategorie) {
    ausgewaehlteKategorie = kategorie;

    formular.reset();

    document.getElementById("kategorie").textContent =
        kategorie;

    document.getElementById("datum").value = heute();

    dialog.showModal();
    document.getElementById("betrag").focus();
}

document.getElementById("abbrechen").onclick = () => {
    dialog.close();
};

formular.addEventListener("submit", function(event) {
    event.preventDefault();

    const eingabe = document.getElementById("betrag")
        .value.trim().replace(",", ".");

    if (!/^\d+(\.\d{1,2})?$/.test(eingabe)) {
        alert("Bitte einen gültigen Betrag eingeben.");
        return;
    }

    const betrag = Math.round(Number(eingabe) * 100);

    if (!Number.isSafeInteger(betrag) || betrag <= 0) {
        alert("Bitte einen gültigen Betrag eingeben.");
        return;
    }

    const buchung = {
        datum: document.getElementById("datum").value,
        kategorie: ausgewaehlteKategorie,
        betrag: betrag,
        beschreibung:
            document.getElementById("beschreibung").value
    };

    // Nur Vorschau – keine Speicherung in Dropbox.
    buchungen.push(buchung);

    dialog.close();
    uebersichtAnzeigen();

    alert("Testbuchung – nicht in Dropbox gespeichert.");
});

function uebersichtAnzeigen() {
    const monat = heute().slice(0, 7);

    const monatsbuchungen = buchungen.filter(
        b => b.datum.startsWith(monat)
    );

    const gesamt = monatsbuchungen.reduce(
        (summe, b) => summe + b.betrag, 0
    );

    document.getElementById("monat").textContent =
        new Intl.DateTimeFormat("de-AT", {
            month: "long",
            year: "numeric",
            timeZone: "Europe/Vienna"
        }).format(new Date());

    document.getElementById("gesamt").textContent =
        euro(gesamt);

    document.getElementById("status").textContent =
        "TESTMODUS – Dropbox nicht verbunden";

    const liste = document.getElementById("ausgabenliste");
    liste.replaceChildren();

    kategorien.forEach(([symbol, name]) => {
        const summe = monatsbuchungen
            .filter(b => b.kategorie === name)
            .reduce((s, b) => s + b.betrag, 0);

        const zeile = document.createElement("div");
        zeile.className = "ausgabenzeile";

        const titel = document.createElement("span");
        titel.textContent = symbol + " " + name;

        const wert = document.createElement("strong");
        wert.textContent = euro(summe);

        zeile.append(titel, wert);
        liste.appendChild(zeile);
    });
}

kategorienAnzeigen();
uebersichtAnzeigen();
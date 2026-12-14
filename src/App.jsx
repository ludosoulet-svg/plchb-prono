import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Trophy, Plus, Lock, Shield, Check, X, ChevronRight, Users, Eye, EyeOff, Pencil, LogOut, Download, Crown, Send, Clock, Home, Star, Flame, Heart } from "lucide-react";
import { supabase } from "./supabaseClient";

const CLUB_LOGO = "/club-logo.png";
const HAND_EXPERT_LOGO = "/hand-expert-logo.png";
const NEW_CLUB_LOGO = "/plchb-logo-final.png";
const SHOP_BANNER_START = new Date("2026-09-01T00:00:00");
const PRIZE_MATCH_DATE = new Date("2026-08-29T19:00:00");
const PRIZE_BANNER_END = new Date(PRIZE_MATCH_DATE.getTime() + 48 * 60 * 60 * 1000);
const PRIZE_POPUP_END = new Date("2026-09-27T18:00:00");
const OCTOBRE_ROSE_START = new Date("2026-10-01T00:00:00");
const OCTOBRE_ROSE_END = new Date("2026-11-01T00:00:00");
const SEASON_MIN_PLAYED = 50; // nombre minimum de matchs pronostiqués pour être classé sur la saison
const VAPID_PUBLIC_KEY = "BOpzZO99HQnSZLg0sB1lravRWGBr3-E9Ea-qiif05X2osj2zpv0NC0xtGy4nSD0RP6IQ0gSuaPYEJz2nYavQl8k";

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map((c) => c.charCodeAt(0)));
}

async function subscribeToPush(username) {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
  try {
    const registration = await navigator.serviceWorker.register("/sw.js");

    let permission = Notification.permission;
    if (permission === "default") {
      permission = await Notification.requestPermission();
    }
    if (permission !== "granted") return;

    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });
    }

    await supabase.from("push_subscriptions").upsert(
      {
        username,
        endpoint: subscription.endpoint,
        p256dh: subscription.toJSON().keys.p256dh,
        auth: subscription.toJSON().keys.auth,
      },
      { onConflict: "endpoint" }
    );
  } catch {
    /* ignore */
  }
}

const FONTS = `
@import url('https://fonts.googleapis.com/css2?family=Oswald:wght@500;600;700&family=Inter:wght@400;500;600&family=Barlow+Condensed:wght@600;700&family=Karla:wght@400;500;700&display=swap');

@media print {
  body * { visibility: hidden; }
  .print-leaderboard, .print-leaderboard * { visibility: visible; }
  .print-leaderboard {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    background: #FFFFFF !important;
    color: #0A2647 !important;
    padding: 24px;
  }
  .print-leaderboard * {
    background: transparent !important;
    color: #0A2647 !important;
    border-color: #ccc !important;
  }
  .no-print { display: none !important; }
}

input[type="number"]::-webkit-outer-spin-button,
input[type="number"]::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
input[type="number"] {
  -moz-appearance: textfield;
}
`;

const COLORS = {
  ink: "#0A2647",
  ink2: "#123B69",
  paper: "#FAF9F4",
  paperDim: "#9FB8D6",
  amber: "#FFD400",
  teal: "#3D8BDB",
  red: "#E2574C",
  green: "#33A554",
  line: "#1E4E80",
};

const BG_GRADIENT = `linear-gradient(180deg, ${COLORS.ink} 0%, #0d2d54 50%, ${COLORS.ink} 100%)`;
const CARD_SHADOW = "0 4px 16px rgba(0,0,0,0.25)";
const AMBER_SHADOW = "0 2px 8px rgba(255,212,0,0.25)";

const ADMIN_PASS = "coach2026";
const NS = "phc"; // pronostics hand club — v2 (clés localStorage pour les préférences personnelles)

// Conversion entre les lignes Supabase (snake_case) et le format utilisé par l'appli
function matchFromRow(row) {
  return {
    id: row.id,
    home: row.home,
    away: row.away,
    category: row.category,
    date: row.match_date,
    status: row.status,
    scoreH: row.score_h,
    scoreA: row.score_a,
  };
}

function predictionsFromRows(rows) {
  const map = {};
  rows.forEach((row) => {
    map[`${row.match_id}__${row.username}`] = { h: row.pred_h, a: row.pred_a };
  });
  return map;
}

// Supabase renvoie au maximum 1000 lignes par requête : on lit les pronostics page par page,
// sinon les plus récents disparaissent de l'affichage dès que la table dépasse ce seuil.
const PREDICTIONS_PAGE_SIZE = 1000;

// Délai de sécurité avant qu'un pronostic juste envoyé puisse de nouveau être remplacé
// par la valeur lue lors d'un rafraîchissement.
const PREDICTION_RELEASE_DELAY_MS = 3000;

async function loadAllPredictions() {
  const rows = [];
  for (let from = 0; ; from += PREDICTIONS_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("predictions")
      .select("*")
      .order("created_at")
      .order("id")
      .range(from, from + PREDICTIONS_PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PREDICTIONS_PAGE_SIZE) return rows;
  }
}

const CATEGORIES =["SM1", "SM2", "SF1", "U18F", "U18M", "U15F", "U15M", "U13F", "U13M"];

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function computePoints(predH, predA, actH, actA) {
  if (predH === actH && predA === actA) return 10; // score exact
  const predDiff = predH - predA;
  const actDiff = actH - actA;
  if (predDiff === actDiff) return 5; // bon vainqueur + bonne différence de buts
  if (Math.sign(predDiff) === Math.sign(actDiff)) return 2; // bon vainqueur seulement
  return 0; // pronostic faux
}

function fmtDate(iso) {
  try {
    const d = new Date(iso);
    const s = d.toLocaleDateString("fr-FR", {
      weekday: "long",
      day: "numeric",
      month: "long",
    });
    const t = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
    return `${s.charAt(0).toUpperCase() + s.slice(1)} · ${t}`;
  } catch {
    return iso;
  }
}

// Heure seule (HH:mm), pour les messages du chat.
function fmtTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

// Compte à rebours avant le coup d'envoi ; null une fois le match commencé.
function getCountdown(targetDate, now) {
  const diff = targetDate.getTime() - now.getTime();
  if (diff <= 0) return null;
  const totalMinutes = Math.floor(diff / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `Il reste ${days}j ${hours}h`;
  if (hours > 0) return `Il reste ${hours}h ${minutes}min`;
  if (minutes > 0) return `Il reste ${minutes}min`;
  return "Moins d'une minute !";
}

// Les 200 derniers messages du chat, du plus ancien au plus récent.
async function loadRecentMessages() {
  const { data, error } = await supabase
    .from("messages")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data || []).reverse();
}

// Affiche une date "YYYY-MM-DD" (colonne date Supabase) au format JJ/MM/AAAA.
function fmtDay(day) {
  const [y, m, d] = String(day).split("-");
  return `${d}/${m}/${y}`;
}

// Convertit une date ISO en valeur compatible avec un input type="datetime-local"
function toLocalInputValue(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function App() {
  const [username, setUsername] = useState(null);
  const [nameInput, setNameInput] = useState("");
  const [emailInput, setEmailInput] = useState("");
  const [loginStep, setLoginStep] = useState("name"); // "name" | "create-pin" | "verify-pin"
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState("");
  const [checkingUser, setCheckingUser] = useState(false);
  const [matches, setMatches] = useState([]);
  const [predictions, setPredictions] = useState({}); // key `${matchId}__${user}` -> {h,a}
  const [tab, setTab] = useState("home");
  const [loading, setLoading] = useState(true);
  const [adminOn, setAdminOn] = useState(false);
  const [adminInput, setAdminInput] = useState("");
  const [adminError, setAdminError] = useState(false);
  const [showAdminInput, setShowAdminInput] = useState(false);
  const [challenges, setChallenges] = useState([]); // [{ id, name, start_date, end_date }], du plus récent au plus ancien
  const [challengeNameInput, setChallengeNameInput] = useState("");
  const [challengeStartInput, setChallengeStartInput] = useState("");
  const [challengeEndInput, setChallengeEndInput] = useState("");
  const [addChallengeError, setAddChallengeError] = useState(false);
  const [confirmingNotifyFor, setConfirmingNotifyFor] = useState(null); // id du challenge en attente de confirmation d'envoi
  const [notifyResult, setNotifyResult] = useState(null); // { id, ok }
  const [showLeaderboardModal, setShowLeaderboardModal] = useState(false);
  const [showPrizePopup, setShowPrizePopup] = useState(() => new Date() < PRIZE_POPUP_END);
  const [showChallengeAnnouncement, setShowChallengeAnnouncement] = useState(false);
  const announcementCheckedRef = useRef(null); // username pour lequel l'annonce a déjà été évaluée
  const [showOctobreRose, setShowOctobreRose] = useState(() => {
    const nowDate = new Date();
    return nowDate >= OCTOBRE_ROSE_START && nowDate < OCTOBRE_ROSE_END;
  });
  const [matchFilter, setMatchFilter] = useState("toBet"); // 'toBet' | 'predicted' | 'closed'
  const [now, setNow] = useState(() => new Date());
  const [showAdminTab, setShowAdminTab] = useState(() => localStorage.getItem(`${NS}:showAdminTab`) === "true");
  const logoTapsRef = useRef([]);

  const handleLogoTap = () => {
    const t = Date.now();
    logoTapsRef.current = [...logoTapsRef.current, t].filter((ts) => t - ts <= 3000);
    if (logoTapsRef.current.length >= 5) {
      logoTapsRef.current = [];
      setShowAdminTab(true);
      localStorage.setItem(`${NS}:showAdminTab`, "true");
      setTab("admin");
    }
  };

  useEffect(() => {
    if (tab === "admin" && !showAdminTab) setTab("home");
  }, [tab, showAdminTab]);

  // Annonce du challenge : affichée à chaque ouverture de l'appli (une fois les matchs chargés),
  // jusqu'à la fin du challenge.
  useEffect(() => {
    if (!username || matches.length === 0 || announcementCheckedRef.current === username) return;
    announcementCheckedRef.current = username;
    if (new Date() < PRIZE_POPUP_END) setShowChallengeAnnouncement(true);
  }, [username, matches]);

  const closeChallengeAnnouncement = () => setShowChallengeAnnouncement(false);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(t);
  }, []);

  // new match form
  const [newHome, setNewHome] = useState("");
  const [newAway, setNewAway] = useState("");
  const [newDate, setNewDate] = useState("");
  const [newCategory, setNewCategory] = useState(CATEGORIES[0]);
  const [registeredUsers, setRegisteredUsers] = useState([]);
  const [userPins, setUserPins] = useState({}); // { [username]: pin | null }
  const [userEmails, setUserEmails] = useState({}); // { [username]: email | null }
  const [confirmingResetFor, setConfirmingResetFor] = useState(null);
  const [seenMatchIds, setSeenMatchIds] = useState([]);
  const [messages, setMessages] = useState([]); // [{ id, username, content, created_at }], du plus ancien au plus récent
  const [newMessageInput, setNewMessageInput] = useState("");
  const [seenMessageIds, setSeenMessageIds] = useState([]); // ids des messages déjà vus par ce licencié
  const messagesListRef = useRef(null);
  const [bonusPoints, setBonusPoints] = useState({}); // { [username]: points } — points attribués manuellement par l'admin
  const [bonusNameInput, setBonusNameInput] = useState("");
  const [bonusPointsInput, setBonusPointsInput] = useState("");
  const knownMatchIdsRef = useRef(null);
  // Suivi des écritures de pronostics vers Supabase, pour que le rafraîchissement
  // périodique ne les écrase pas avec une valeur serveur pas encore à jour.
  const pendingPredictionWritesRef = useRef(new Map()); // clé -> nombre d'écritures en cours
  const predictionWriteSeqRef = useRef(0); // augmente à chaque écriture terminée
  const settledPredictionSeqRef = useRef(new Map()); // clé -> numéro de sa dernière écriture terminée
  const latestPredictionSubmitRef = useRef(new Map()); // clé -> numéro de la dernière validation
  const confirmedPredictionRef = useRef(new Map()); // clé -> dernière valeur connue comme enregistrée
  const [failedPredictions, setFailedPredictions] = useState({}); // clé -> {h,a} non enregistré

  const beginPredictionWrite = (keys) => {
    const pending = pendingPredictionWritesRef.current;
    keys.forEach((k) => pending.set(k, (pending.get(k) || 0) + 1));
  };

  const endPredictionWrite = (keys) => {
    const pending = pendingPredictionWritesRef.current;
    const seq = ++predictionWriteSeqRef.current;
    keys.forEach((k) => {
      const remaining = (pending.get(k) || 0) - 1;
      if (remaining > 0) pending.set(k, remaining);
      else pending.delete(k);
      settledPredictionSeqRef.current.set(k, seq);
    });
  };

  // Efface le message d'échec si la valeur non confirmée apparaît finalement comme enregistrée.
  useEffect(() => {
    const recovered = Object.keys(failedPredictions).filter(
      (k) => predictions[k] && predictions[k].h === failedPredictions[k].h && predictions[k].a === failedPredictions[k].a
    );
    if (recovered.length === 0) return;
    setFailedPredictions((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !recovered.includes(k))));
  }, [predictions, failedPredictions]);

  const loadAll = useCallback(async () => {
    setLoading(true);

    const storedUsername = localStorage.getItem(`${NS}:username`);
    if (storedUsername) setUsername(storedUsername);

    try {
      const { data, error } = await supabase.from("matches").select("*").order("match_date");
      if (error) throw error;
      const initialMatches = (data || []).map(matchFromRow);
      setMatches(initialMatches);
      knownMatchIdsRef.current = new Set(initialMatches.map((match) => match.id));
    } catch {
      setMatches([]);
    }

    try {
      setPredictions(predictionsFromRows(await loadAllPredictions()));
    } catch {
      setPredictions({});
    }

    try {
      const { data, error } = await supabase.from("registered_users").select("username, pin, email");
      if (error) throw error;
      setRegisteredUsers((data || []).map((r) => r.username).sort());
      const pins = {};
      const emails = {};
      (data || []).forEach((r) => {
        pins[r.username] = r.pin || null;
        emails[r.username] = r.email || null;
      });
      setUserPins(pins);
      setUserEmails(emails);
    } catch {
      setRegisteredUsers([]);
      setUserPins({});
      setUserEmails({});
    }

    try {
      const s = localStorage.getItem(`${NS}:seenMatchIds`);
      setSeenMatchIds(s ? JSON.parse(s) : []);
    } catch {
      setSeenMatchIds([]);
    }

    try {
      const { data, error } = await supabase.from("bonus_points").select("*");
      if (error) throw error;
      const map = {};
      (data || []).forEach((row) => {
        map[row.username] = row.points;
      });
      setBonusPoints(map);
    } catch {
      setBonusPoints({});
    }

    try {
      const { data, error } = await supabase.from("challenges").select("*").order("start_date", { ascending: false });
      if (error) throw error;
      setChallenges(data || []);
    } catch {
      setChallenges([]);
    }

    try {
      setMessages(await loadRecentMessages());
    } catch {
      setMessages([]);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Les matchs/pronostics sont partagés entre tous les licenciés, mais chaque appareil
  // ne les récupère qu'une fois au chargement. On réactualise donc en tâche de fond
  // pour que les matchs ajoutés par l'admin (ou les résultats saisis) apparaissent
  // sans qu'il soit nécessaire de recharger la page.
  const refreshShared = useCallback(async () => {
    try {
      const { data, error } = await supabase.from("matches").select("*").order("match_date");
      if (error) throw error;
      const nextMatches = (data || []).map(matchFromRow);
      setMatches(nextMatches);

      const nextIds = new Set(nextMatches.map((match) => match.id));
      if (knownMatchIdsRef.current === null) {
        // Premier chargement : on mémorise les matchs existants sans notifier.
        knownMatchIdsRef.current = nextIds;
      } else {
        const newlyAdded = nextMatches.filter((match) => !knownMatchIdsRef.current.has(match.id));
        knownMatchIdsRef.current = nextIds;
        if (newlyAdded.length > 0 && typeof Notification !== "undefined" && Notification.permission === "granted") {
          newlyAdded.forEach((match) => {
            new Notification("Nouveau match à pronostiquer", {
              body: `${match.home} vs ${match.away} — ${fmtDate(match.date)}`,
            });
          });
        }
      }
    } catch {
      /* ignore */
    }
    try {
      const seqAtStart = predictionWriteSeqRef.current;
      const fetched = predictionsFromRows(await loadAllPredictions());
      // Clés à préserver : écriture encore en cours, ou terminée après le départ de cette lecture
      // (la réponse reçue peut alors être antérieure à l'écriture).
      const protectedKeys = new Set(pendingPredictionWritesRef.current.keys());
      settledPredictionSeqRef.current.forEach((seq, k) => {
        if (seq > seqAtStart) protectedKeys.add(k);
      });
      setPredictions((prev) => {
        const merged = { ...fetched };
        protectedKeys.forEach((k) => {
          if (prev[k]) merged[k] = prev[k];
          else delete merged[k]; // suppression ou renommage en cours : ne pas faire réapparaître la clé
        });
        return merged;
      });
    } catch {
      /* ignore */
    }
    try {
      const { data, error } = await supabase.from("registered_users").select("username, pin, email");
      if (error) throw error;
      setRegisteredUsers((data || []).map((r) => r.username).sort());
      const pins = {};
      const emails = {};
      (data || []).forEach((r) => {
        pins[r.username] = r.pin || null;
        emails[r.username] = r.email || null;
      });
      setUserPins(pins);
      setUserEmails(emails);
    } catch {
      /* ignore */
    }
    try {
      const { data, error } = await supabase.from("bonus_points").select("*");
      if (error) throw error;
      const map = {};
      (data || []).forEach((row) => {
        map[row.username] = row.points;
      });
      setBonusPoints(map);
    } catch {
      /* ignore */
    }
    try {
      const { data, error } = await supabase.from("challenges").select("*").order("start_date", { ascending: false });
      if (error) throw error;
      setChallenges(data || []);
    } catch {
      /* ignore */
    }
    try {
      setMessages(await loadRecentMessages());
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const t = setInterval(refreshShared, 20000);
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshShared();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshShared]);

  const registerUser = async (name) => {
    try {
      await supabase.from("registered_users").upsert({ username: name }, { onConflict: "username" });
      setRegisteredUsers((prev) => (prev.includes(name) ? prev : [...prev, name].sort()));
    } catch {
      /* ignore */
    }
  };

  // Attribue (ajoute) des points bonus manuels à un licencié dans le classement général.
  // Si le licencié n'existe pas encore, il est créé et inscrit.
  const addBonusPoints = async (name, points) => {
    const cleanName = name.trim().toLowerCase();
    if (!cleanName || !Number.isFinite(points)) return;
    const newTotal = (bonusPoints[cleanName] || 0) + points;
    setBonusPoints((prev) => ({ ...prev, [cleanName]: newTotal }));
    try {
      await supabase.from("bonus_points").upsert({ username: cleanName, points: newTotal }, { onConflict: "username" });
    } catch {
      /* ignore */
    }
    await registerUser(cleanName);
  };

  const resetBonusPoints = async (name) => {
    setBonusPoints((prev) => {
      const next = { ...prev };
      delete next[name];
      return next;
    });
    try {
      await supabase.from("bonus_points").delete().eq("username", name);
    } catch {
      /* ignore */
    }
  };

  // Retire un licencié du registre ET efface ses pronostics (il ne comptera plus dans le classement).
  const removeLicencie = async (name) => {
    setRegisteredUsers((prev) => prev.filter((n) => n !== name));
    setUserPins((prev) => {
      const next = { ...prev };
      delete next[name];
      return next;
    });
    setUserEmails((prev) => {
      const next = { ...prev };
      delete next[name];
      return next;
    });
    try {
      await supabase.from("registered_users").delete().eq("username", name);
    } catch {
      /* ignore */
    }
    const removedKeys = Object.keys(predictions).filter((key) => key.split("__")[1] === name);
    beginPredictionWrite(removedKeys);
    setPredictions((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key.split("__")[1] !== name)));
    try {
      await supabase.from("predictions").delete().eq("username", name);
    } catch {
      /* ignore */
    } finally {
      endPredictionWrite(removedKeys);
    }
    if (bonusPoints[name] !== undefined) {
      await resetBonusPoints(name);
    }
  };

  // Réinitialise le code secret d'un licencié : à sa prochaine connexion, l'appli
  // lui proposera d'en créer un nouveau (même flux qu'une première connexion).
  const resetPin = async (name) => {
    setUserPins((prev) => ({ ...prev, [name]: null }));
    setConfirmingResetFor(null);
    try {
      await supabase.from("registered_users").update({ pin: null }).eq("username", name);
    } catch {
      /* ignore */
    }
  };

  // Met à jour le nom et/ou l'email d'un licencié (faute de frappe, etc.) en conservant
  // ses pronostics, son code secret et ses points bonus déjà enregistrés. Toujours un
  // UPDATE de la ligne existante dans registered_users, jamais un INSERT (pas de doublon).
  const updateLicencie = async (oldName, newName, newEmail) => {
    const cleanName = newName.trim().toLowerCase();
    const cleanEmail = newEmail.trim() || null;
    if (!cleanName) return { error: "Le nom ne peut pas être vide." };
    const nameChanged = cleanName !== oldName;
    if (nameChanged && registeredUsers.filter((n) => n !== oldName).includes(cleanName)) {
      return { error: "Ce nom est déjà utilisé." };
    }

    // Anciennes et nouvelles clés des pronostics concernés par un changement de nom.
    const renamedKeys = nameChanged
      ? Object.keys(predictions)
          .filter((key) => key.split("__")[1] === oldName)
          .flatMap((key) => [key, `${key.split("__")[0]}__${cleanName}`])
      : [];

    if (nameChanged) {
      beginPredictionWrite(renamedKeys);
      setRegisteredUsers((prev) => prev.map((n) => (n === oldName ? cleanName : n)).sort());
      setUserPins((prev) => {
        if (!(oldName in prev)) return prev;
        const next = { ...prev };
        next[cleanName] = next[oldName];
        delete next[oldName];
        return next;
      });
      setPredictions((prev) => {
        const next = {};
        Object.entries(prev).forEach(([key, val]) => {
          const [matchId, user] = key.split("__");
          next[user === oldName ? `${matchId}__${cleanName}` : key] = val;
        });
        return next;
      });
      setBonusPoints((prev) => {
        if (!(oldName in prev)) return prev;
        const next = { ...prev };
        next[cleanName] = next[oldName];
        delete next[oldName];
        return next;
      });
    }
    setUserEmails((prev) => {
      const next = { ...prev };
      if (nameChanged) delete next[oldName];
      next[cleanName] = cleanEmail;
      return next;
    });

    try {
      await supabase.from("registered_users").update({ username: cleanName, email: cleanEmail }).eq("username", oldName);
    } catch {
      /* ignore */
    }
    if (nameChanged) {
      try {
        await supabase.from("predictions").update({ username: cleanName }).eq("username", oldName);
      } catch {
        /* ignore */
      } finally {
        endPredictionWrite(renamedKeys);
      }
      try {
        await supabase.from("bonus_points").update({ username: cleanName }).eq("username", oldName);
      } catch {
        /* ignore */
      }
    }

    return { error: null };
  };

  // Vrai si ce prénom/nom n'est encore jamais apparu dans registeredUsers : on ne
  // demande l'email qu'à cette toute première inscription, jamais aux connexions suivantes.
  const isNewUser = useMemo(() => {
    const name = nameInput.trim().toLowerCase();
    return name !== "" && !registeredUsers.includes(name);
  }, [nameInput, registeredUsers]);

  const isValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput.trim());

  // Étape 1 : on vérifie si ce licencié a déjà un compte (et un code) avant de savoir
  // s'il faut lui proposer de créer un code secret ou de saisir celui qu'il a déjà.
  const handleNameContinue = async () => {
    const name = nameInput.trim().toLowerCase();
    if (!name) return;
    if (isNewUser && !isValidEmail) return;
    setCheckingUser(true);
    setPinError("");
    try {
      const { data, error } = await supabase.from("registered_users").select("pin").eq("username", name).maybeSingle();
      if (error) throw error;
      setLoginStep(data && data.pin ? "verify-pin" : "create-pin");
    } catch {
      setPinError("Impossible de vérifier ton compte, réessaie.");
    } finally {
      setCheckingUser(false);
    }
  };

  const backToName = () => {
    setLoginStep("name");
    setPinInput("");
    setPinError("");
  };

  const confirmCreatePin = async () => {
    if (!/^\d{4}$/.test(pinInput)) {
      setPinError("Le code doit contenir exactement 4 chiffres.");
      return;
    }
    const name = nameInput.trim().toLowerCase();
    const isFirstRegistration = !registeredUsers.includes(name);
    const payload = isFirstRegistration
      ? { username: name, pin: pinInput, email: emailInput.trim() }
      : { username: name, pin: pinInput };
    try {
      await supabase.from("registered_users").upsert(payload, { onConflict: "username" });
    } catch {
      /* ignore */
    }
    setRegisteredUsers((prev) => (prev.includes(name) ? prev : [...prev, name].sort()));
    setUserPins((prev) => ({ ...prev, [name]: pinInput }));
    if (isFirstRegistration) {
      setUserEmails((prev) => ({ ...prev, [name]: emailInput.trim() || null }));
    }
    localStorage.setItem(`${NS}:username`, name);
    setUsername(name);
  };

  const confirmVerifyPin = async () => {
    const name = nameInput.trim().toLowerCase();
    setPinError("");
    setCheckingUser(true);
    try {
      const { data, error } = await supabase.from("registered_users").select("pin").eq("username", name).maybeSingle();
      if (error) throw error;
      if (data && data.pin === pinInput) {
        localStorage.setItem(`${NS}:username`, name);
        setUsername(name);
      } else {
        setPinError("Code incorrect.");
      }
    } catch {
      setPinError("Impossible de vérifier ton code, réessaie.");
    } finally {
      setCheckingUser(false);
    }
  };

  const logout = async () => {
    localStorage.removeItem(`${NS}:username`);
    setUsername(null);
    setNameInput("");
    setEmailInput("");
    setLoginStep("name");
    setPinInput("");
    setPinError("");
    localStorage.removeItem(`${NS}:showAdminTab`);
    setShowAdminTab(false);
    setTab("home"); // la prochaine connexion s'ouvre sur l'Accueil
  };

  const [addMatchError, setAddMatchError] = useState(false);

  const addMatch = async () => {
    if (!newHome.trim() || !newAway.trim() || !newDate) {
      setAddMatchError(true);
      return;
    }
    setAddMatchError(false);
    try {
      const { data, error } = await supabase
        .from("matches")
        .insert({
          home: newHome.trim(),
          away: newAway.trim(),
          category: newCategory,
          match_date: new Date(newDate).toISOString(),
          status: "upcoming",
        })
        .select()
        .single();
      if (error) throw error;
      const match = matchFromRow(data);
      setMatches((prev) => [...prev, match].sort((a, b) => new Date(a.date) - new Date(b.date)));
      knownMatchIdsRef.current?.add(match.id);

      try {
        await supabase.functions.invoke("send-match-notification", {
          body: {
            title: "Nouveau match à pronostiquer",
            body: `${newHome.trim()} vs ${newAway.trim()} — pense à parier !`,
          },
        });
      } catch (e) {
        // ignore silently, ne bloque pas l'ajout du match si la notification échoue
      }
    } catch {
      /* ignore */
    }
    setNewHome("");
    setNewAway("");
    setNewDate("");
  };

  const addChallenge = async () => {
    if (!challengeNameInput.trim() || !challengeStartInput || !challengeEndInput || challengeEndInput < challengeStartInput) {
      setAddChallengeError(true);
      return;
    }
    setAddChallengeError(false);
    try {
      const { data, error } = await supabase
        .from("challenges")
        .insert({ name: challengeNameInput.trim(), start_date: challengeStartInput, end_date: challengeEndInput })
        .select()
        .single();
      if (error) throw error;
      setChallenges((prev) => [...prev, data].sort((a, b) => b.start_date.localeCompare(a.start_date)));
      setChallengeNameInput("");
      setChallengeStartInput("");
      setChallengeEndInput("");
    } catch {
      setAddChallengeError(true);
    }
  };

  // Envoie une notification push à tous les licenciés abonnés (via la fonction Edge).
  const notifyChallenge = async (c) => {
    setConfirmingNotifyFor(null);
    try {
      const { error } = await supabase.functions.invoke("send-match-notification", {
        body: {
          title: "Challenge pronostics",
          body: `${c.name} (du ${fmtDay(c.start_date)} au ${fmtDay(c.end_date)}) — pronostique et grimpe au classement !`,
        },
      });
      setNotifyResult({ id: c.id, ok: !error });
    } catch {
      setNotifyResult({ id: c.id, ok: false });
    }
  };

  const removeChallenge = async (id) => {
    setChallenges((prev) => prev.filter((c) => c.id !== id));
    try {
      await supabase.from("challenges").delete().eq("id", id);
    } catch {
      /* ignore */
    }
  };

  const removeMatch = async (id) => {
    setMatches((prev) => prev.filter((m) => m.id !== id));
    try {
      await supabase.from("matches").delete().eq("id", id);
    } catch {
      /* ignore */
    }
  };

  const editMatch = async (id, updates) => {
    setMatches((prev) =>
      prev.map((m) => (m.id === id ? { ...m, ...updates } : m)).sort((a, b) => new Date(a.date) - new Date(b.date))
    );
    try {
      const row = {};
      if (updates.home !== undefined) row.home = updates.home;
      if (updates.away !== undefined) row.away = updates.away;
      if (updates.date !== undefined) row.match_date = updates.date;
      if (updates.category !== undefined) row.category = updates.category;
      await supabase.from("matches").update(row).eq("id", id);
    } catch {
      /* ignore */
    }
  };

  const setResult = async (id, scoreH, scoreA) => {
    setMatches((prev) =>
      prev.map((m) => (m.id === id ? { ...m, status: "finished", scoreH: Number(scoreH), scoreA: Number(scoreA) } : m))
    );
    try {
      await supabase.from("matches").update({ status: "finished", score_h: Number(scoreH), score_a: Number(scoreA) }).eq("id", id);
    } catch {
      /* ignore */
    }
  };

  const reopenMatch = async (id) => {
    setMatches((prev) => prev.map((m) => (m.id === id ? { ...m, status: "upcoming", scoreH: null, scoreA: null } : m)));
    try {
      await supabase.from("matches").update({ status: "upcoming", score_h: null, score_a: null }).eq("id", id);
    } catch {
      /* ignore */
    }
  };

  const myPrediction = (matchId) => predictions[`${matchId}__${username}`];

  const isLocked = (match) => now >= new Date(match.date);

  const submitPrediction = async (matchId, h, a) => {
    if (h === "" || a === "" || !username) return;
    const match = matches.find((m) => m.id === matchId);
    if (!match || isLocked(match)) return; // coup d'envoi passé : plus de pronostic possible
    const key = `${matchId}__${username}`;
    const value = { h: Number(h), a: Number(a) };
    if (!pendingPredictionWritesRef.current.has(key)) confirmedPredictionRef.current.set(key, predictions[key]);
    const submitId = (latestPredictionSubmitRef.current.get(key) || 0) + 1;
    latestPredictionSubmitRef.current.set(key, submitId);
    beginPredictionWrite([key]);
    setFailedPredictions((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key)));
    setPredictions((prev) => ({ ...prev, [key]: value }));
    let saved = false;
    try {
      // Supabase ne lève pas d'exception en cas d'échec : il renvoie un champ error.
      const { error } = await supabase
        .from("predictions")
        .upsert(
          { match_id: matchId, username, pred_h: value.h, pred_a: value.a, updated_at: new Date().toISOString() },
          { onConflict: "match_id,username" }
        );
      if (error) throw error;
      confirmedPredictionRef.current.set(key, value);
      saved = true;
    } catch {
      /* signalé ci-dessous */
    } finally {
      // La clé reste protégée quelques secondes après la réponse du serveur : un rafraîchissement
      // lancé juste après la confirmation ne peut pas encore remplacer la valeur affichée.
      setTimeout(() => endPredictionWrite([key]), PREDICTION_RELEASE_DELAY_MS);
    }
    // Échec de la validation la plus récente : on revient à la valeur enregistrée et on prévient.
    if (!saved && latestPredictionSubmitRef.current.get(key) === submitId) {
      const previous = confirmedPredictionRef.current.get(key);
      setPredictions((prev) => {
        const next = { ...prev };
        if (previous) next[key] = previous;
        else delete next[key];
        return next;
      });
      setFailedPredictions((prev) => ({ ...prev, [key]: value }));
      refreshShared();
    }
  };

  const buildLeaderboard = useCallback(
    (matchList) => {
      const totals = {}; // user -> {points, exact, played}
      matchList
        .filter((m) => m.status === "finished")
        .forEach((m) => {
          Object.entries(predictions).forEach(([key, pred]) => {
            const [matchId, user] = key.split("__");
            if (matchId !== m.id) return;
            const pts = computePoints(pred.h, pred.a, m.scoreH, m.scoreA);
            if (!totals[user]) totals[user] = { points: 0, exact: 0, played: 0 };
            totals[user].points += pts;
            totals[user].played += 1;
            if (pts === 10) totals[user].exact += 1;
          });
        });
      return Object.entries(totals)
        .map(([user, v]) => ({ user, ...v }))
        .sort((a, b) => b.points - a.points || b.exact - a.exact);
    },
    [predictions]
  );

  const seasonLeaderboard = useMemo(() => {
    const base = buildLeaderboard(matches);
    const byUser = Object.fromEntries(base.map((row) => [row.user, { ...row }]));
    Object.entries(bonusPoints).forEach(([user, bonus]) => {
      if (!bonus) return;
      if (!byUser[user]) {
        byUser[user] = { user, points: 0, exact: 0, played: 0 };
      }
      byUser[user].points += bonus;
      byUser[user].bonus = bonus;
    });
    // Classement saison : ratio points/match. Il faut au moins SEASON_MIN_PLAYED matchs pronostiqués
    // pour être classé ; les autres sont listés à la suite, sans rang.
    const rows = Object.values(byUser).map((row) => ({
      ...row,
      ratio: row.played > 0 ? row.points / row.played : 0,
      eligible: row.played >= SEASON_MIN_PLAYED,
    }));
    const byRatio = (a, b) => b.ratio - a.ratio || b.points - a.points || b.exact - a.exact;
    return [...rows.filter((r) => r.eligible).sort(byRatio), ...rows.filter((r) => !r.eligible).sort(byRatio)];
  }, [matches, buildLeaderboard, bonusPoints]);

  // Seuls les licenciés classés (au moins SEASON_MIN_PLAYED matchs) ont un rang.
  const myRankIndex = seasonLeaderboard.findIndex((row) => row.user === username);
  const myRank = myRankIndex >= 0 && seasonLeaderboard[myRankIndex].eligible ? myRankIndex + 1 : 0;

  // Combine le registre des inscriptions avec les noms trouvés dans les pronostics
  // (utile pour les licenciés qui s'étaient déjà connectés avant la mise en place du registre).
  const allLicencies = useMemo(() => {
    const names = new Set(registeredUsers);
    Object.keys(predictions).forEach((key) => {
      const user = key.split("__")[1];
      if (user) names.add(user);
    });
    return Array.from(names).sort();
  }, [registeredUsers, predictions]);

  // Un seul classement : celui de la saison.
  const leaderboard = seasonLeaderboard;

  const upcoming = matches.filter((m) => m.status === "upcoming");
  const finished = matches.filter((m) => m.status === "finished").reverse();

  const matchesToBetCount = upcoming.filter((m) => !isLocked(m) && !myPrediction(m.id)).length;
  const matchesPredictedCount = upcoming.filter((m) => !isLocked(m) && myPrediction(m.id)).length;

  useEffect(() => {
    if (tab !== "matches" || matches.length === 0) return;
    const allIds = matches.map((m) => m.id);
    const merged = Array.from(new Set([...seenMatchIds, ...allIds]));
    if (merged.length !== seenMatchIds.length) {
      setSeenMatchIds(merged);
      localStorage.setItem(`${NS}:seenMatchIds`, JSON.stringify(merged));
    }
  }, [tab, matches, seenMatchIds]);

  // Messages déjà vus, mémorisés par licencié sur cet appareil.
  useEffect(() => {
    if (!username) return;
    try {
      const stored = JSON.parse(localStorage.getItem(`${NS}:seenMessageIds:${username}`) || "[]");
      setSeenMessageIds(Array.isArray(stored) ? stored : []);
    } catch {
      setSeenMessageIds([]);
    }
  }, [username]);

  // Les messages que j'ai écrits moi-même ne comptent pas comme "nouveaux".
  const newMessagesCount = messages.filter((m) => m.username !== username && !seenMessageIds.includes(m.id)).length;

  // Ouvrir l'onglet Messages (ou y recevoir un message) marque tout comme vu.
  // On ne garde que les ids encore présents dans la liste chargée pour que la mémoire ne grossisse pas.
  useEffect(() => {
    if (tab !== "messages" || !username) return;
    const ids = messages.map((m) => m.id).filter((id) => !String(id).startsWith("tmp-"));
    if (ids.length === 0) return;
    const merged = Array.from(new Set([...seenMessageIds, ...ids])).filter((id) => ids.includes(id));
    const unchanged = merged.length === seenMessageIds.length && merged.every((id) => seenMessageIds.includes(id));
    if (unchanged) return;
    setSeenMessageIds(merged);
    try {
      localStorage.setItem(`${NS}:seenMessageIds:${username}`, JSON.stringify(merged));
    } catch {
      /* ignore */
    }
  }, [tab, messages, username, seenMessageIds]);

  // Défile vers le message le plus récent à l'ouverture de l'onglet et à chaque nouveau message.
  useEffect(() => {
    if (tab !== "messages" || !messagesListRef.current) return;
    messagesListRef.current.scrollTop = messagesListRef.current.scrollHeight;
  }, [tab, messages.length]);

  // Le chat se réactualise plus vite que le reste de l'appli tant que l'onglet est ouvert.
  useEffect(() => {
    if (tab !== "messages") return;
    const t = setInterval(async () => {
      try {
        setMessages(await loadRecentMessages());
      } catch {
        /* ignore */
      }
    }, 5000);
    return () => clearInterval(t);
  }, [tab]);

  const sendMessage = async () => {
    const content = newMessageInput.trim();
    if (!content || !username) return;
    const tempId = `tmp-${Date.now()}`;
    setMessages((prev) => [...prev, { id: tempId, username, content, created_at: new Date().toISOString() }]);
    setNewMessageInput("");
    try {
      const { data, error } = await supabase.from("messages").insert({ username, content }).select().single();
      if (error) throw error;
      setMessages((prev) => {
        const withoutTemp = prev.filter((m) => m.id !== tempId);
        return withoutTemp.some((m) => m.id === data.id) ? withoutTemp : [...withoutTemp, data];
      });
    } catch {
      // L'envoi a échoué : on retire le message provisoire et on rend le texte à l'utilisateur.
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setNewMessageInput((current) => current || content);
    }
  };

  const removeMessage = async (id) => {
    if (String(id).startsWith("tmp-")) return;
    setMessages((prev) => prev.filter((m) => m.id !== id));
    try {
      await supabase.from("messages").delete().eq("id", id);
    } catch {
      /* ignore */
    }
  };

  const showShopBanner = new Date() >= SHOP_BANNER_START;

  if (loading) {
    return (
      <div style={{ background: BG_GRADIENT, minHeight: "100vh" }} className="flex items-center justify-center">
        <div style={{ position: "fixed", top: 0, left: 0, right: 0, height: 4, background: COLORS.amber, zIndex: 50 }} />
        <style>{FONTS}</style>
        <div style={{ color: COLORS.paperDim, fontFamily: "Inter, sans-serif" }}>Chargement…</div>
      </div>
    );
  }

  if (!username) {
    return (
      <div
        style={{
          background: BG_GRADIENT,
          height: `calc(100dvh - ${showShopBanner ? 136 : 82}px - env(safe-area-inset-bottom))`,
          overflowY: "auto",
          marginTop: 57,
          fontFamily: "Inter, sans-serif",
        }}
        className="flex items-start justify-center px-6 pt-2"
      >
        <div style={{ position: "fixed", top: 0, left: 0, right: 0, height: 4, background: COLORS.amber, zIndex: 50 }} />
        <HandExpertBanner />
        <div style={{ position: "fixed", top: 53, left: 0, right: 0, height: 4, background: COLORS.amber, zIndex: 50 }} />
        <style>{FONTS}</style>
        <div style={{ background: COLORS.ink2, border: `1px solid ${COLORS.line}`, boxShadow: CARD_SHADOW }} className="w-full max-w-sm rounded p-6">
          <img src={NEW_CLUB_LOGO} alt="PLCHB Pronostic" className="w-full max-w-[280px] mx-auto mb-4 object-contain" />

          {loginStep === "name" && (
            <>
              <p style={{ color: COLORS.paperDim }} className="text-sm mb-3 text-center">
                Entrez votre prénom et votre nom pour accéder aux pronostics
              </p>
              <input
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value.toLowerCase())}
                onKeyDown={(e) => e.key === "Enter" && handleNameContinue()}
                placeholder="prénom nom"
                style={{ background: COLORS.ink, color: COLORS.paper, border: `1px solid ${COLORS.line}`, textTransform: "lowercase" }}
                className="w-full rounded px-3 py-2 mb-3 outline-none focus:ring-2 text-center"
              />
              {isNewUser && (
                <>
                  <input
                    type="email"
                    required
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleNameContinue()}
                    placeholder="Ton adresse email"
                    style={{ background: COLORS.ink, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
                    className="w-full rounded px-3 py-2 mb-1 outline-none focus:ring-2 text-center"
                  />
                  <p style={{ color: COLORS.paperDim }} className="text-xs mb-3">
                    Pour te recontacter si besoin (ne sera demandé qu'une seule fois).
                  </p>
                </>
              )}
            </>
          )}

          {loginStep !== "name" && (
            <>
              <div style={{ color: COLORS.paperDim }} className="text-sm mb-2 flex items-center justify-between">
                <span>
                  Connexion : <span style={{ color: COLORS.paper }} className="font-medium">{nameInput.trim().toLowerCase()}</span>
                </span>
                <button onClick={backToName} style={{ color: COLORS.teal }} className="text-xs underline">
                  Changer
                </button>
              </div>
              <p style={{ color: COLORS.paperDim }} className="text-xs mb-2">
                {loginStep === "create-pin"
                  ? "Crée un code secret à 4 chiffres. Ce code te sera redemandé pour te reconnecter et protège ton nom."
                  : "Entre ton code secret à 4 chiffres pour te reconnecter."}
              </p>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={pinInput}
                onChange={(e) => {
                  setPinInput(e.target.value.replace(/\D/g, "").slice(0, 4));
                  setPinError("");
                }}
                onKeyDown={(e) => e.key === "Enter" && (loginStep === "create-pin" ? confirmCreatePin() : confirmVerifyPin())}
                placeholder="••••"
                style={{ background: COLORS.ink, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
                className="w-full rounded px-3 py-2 mb-2 outline-none focus:ring-2 text-center text-lg tracking-[0.5em]"
              />
            </>
          )}

          {pinError && (
            <div style={{ color: COLORS.red }} className="text-xs mb-2">
              {pinError}
            </div>
          )}

          <button
            onClick={loginStep === "name" ? handleNameContinue : loginStep === "create-pin" ? confirmCreatePin : confirmVerifyPin}
            disabled={checkingUser || (loginStep === "name" && isNewUser && !isValidEmail)}
            style={{
              background: COLORS.amber,
              color: COLORS.ink,
              boxShadow: AMBER_SHADOW,
              opacity: checkingUser || (loginStep === "name" && isNewUser && !isValidEmail) ? 0.6 : 1,
            }}
            className="w-full rounded py-2 font-semibold active:scale-95"
          >
            {checkingUser ? "…" : "Continuer"}
          </button>
        </div>

        <div style={{ position: "fixed", bottom: 0, left: 0, right: 0, zIndex: 45 }}>
          <div
            style={{ background: COLORS.ink, display: "flex", justifyContent: "flex-end", paddingRight: 12, paddingBottom: showShopBanner ? 4 : "calc(4px + env(safe-area-inset-bottom))" }}
          >
            <img src="/ludo-signature-tag.png" alt="" style={{ height: 21, objectFit: "contain" }} />
          </div>
          {showShopBanner && (
            <a
              href="https://www.helloasso.com/associations/plaisir-les-clayes-handball/boutiques/boutique-plaisir-les-clayes-hb"
              target="_blank"
              rel="noopener noreferrer"
              style={{ background: COLORS.amber, borderTop: `1px solid ${COLORS.line}`, paddingBottom: "calc(0.875rem + env(safe-area-inset-bottom))" }}
              className="flex items-center justify-center pt-3.5"
            >
              <span style={{ fontFamily: "Oswald, sans-serif", color: COLORS.ink, letterSpacing: "0.04em" }} className="text-sm font-semibold uppercase">
                Ici, votre boutique du club
              </span>
            </a>
          )}
        </div>
      </div>
    );
  }

  return (
    <div style={{ background: BG_GRADIENT, minHeight: "100vh", fontFamily: "Inter, sans-serif", paddingTop: 57, paddingLeft: "env(safe-area-inset-left)", paddingRight: "env(safe-area-inset-right)" }}>
      <div style={{ position: "fixed", top: 0, left: 0, right: 0, height: 4, background: COLORS.amber, zIndex: 50 }} />
      <HandExpertBanner />
      <div style={{ position: "fixed", top: 53, left: 0, right: 0, height: 4, background: COLORS.amber, zIndex: 50 }} />
      <style>{FONTS}</style>

      {/* header */}
      <div style={{ borderBottom: `1px solid ${COLORS.line}` }} className="px-4 pt-5 pb-3">
        <div className="flex items-center justify-between mb-1">
          <img src={CLUB_LOGO} alt="Logo PLCHB" className="h-12 w-12 object-contain" onClick={handleLogoTap} />
          <div className="flex flex-col items-center gap-1">
            <div style={{ color: COLORS.amber }} className="text-lg font-bold">
              {username}
              {myRank > 0 && <span className="text-[11px] font-normal ml-1">({myRank}e)</span>}
            </div>
            <button
              onClick={logout}
              style={{ color: COLORS.amber, border: `1px solid ${COLORS.amber}` }}
              className="relative flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full after:absolute after:inset-x-0 after:-inset-y-[9px] after:content-['']"
            >
              <LogOut size={14} />
              Déconnexion
            </button>
          </div>
          <img src={CLUB_LOGO} alt="Logo PLCHB" className="h-12 w-12 object-contain" />
        </div>
      </div>

      {/* tabs */}
      {(() => {
        const tabs = [
          ["home", "Accueil"],
          ["matches", "Matchs"],
          ["leaderboard", "Classement"],
          ["messages", "Messages"],
          ...(showAdminTab ? [["admin", "Admin"]] : []),
        ];
        return (
          <div className={`grid pt-3 gap-1 ${tabs.length > 4 ? "px-2 sm:px-4" : "px-4"}`} style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(max-content, 1fr))` }}>
            {tabs.map(([key, label]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                style={{
                  color: tab === key ? COLORS.ink : COLORS.paperDim,
                  background: tab === key ? COLORS.amber : "transparent",
                  border: tab === key ? "none" : `1px solid ${COLORS.line}`,
                  boxShadow: tab === key ? "0 2px 6px rgba(255,212,0,0.3)" : "none",
                }}
                className={`relative min-h-[44px] rounded py-2 ${tabs.length > 4 ? "text-[11px]" : "text-xs"} sm:text-sm font-medium`}
              >
                {key === "home" ? (
                  <span className={`flex items-center justify-center ${tabs.length > 4 ? "flex-col sm:flex-row sm:gap-1" : "gap-1"}`}>
                    <Home size={13} strokeWidth={1.75} aria-hidden="true" />
                    {label}
                  </span>
                ) : (
                  label
                )}
                {key === "messages" && newMessagesCount > 0 && tab !== "messages" && (
                  <span
                    style={{ background: COLORS.red, color: COLORS.paper }}
                    className="absolute -top-1 -right-1 h-[18px] min-w-[18px] px-1 rounded-full text-[11px] font-bold flex items-center justify-center"
                  >
                    {newMessagesCount}
                  </span>
                )}
              </button>
            ))}
          </div>
        );
      })()}

      <div className="p-4 space-y-4" style={{ paddingBottom: `calc(${showShopBanner ? "10rem" : "1rem"} + env(safe-area-inset-bottom))` }}>
        {tab === "home" && (
          <HomeTab
            username={username}
            matches={matches}
            predictions={predictions}
            leaderboard={leaderboard}
            now={now}
            onShowLeaderboard={() => setTab("leaderboard")}
          />
        )}

        {tab === "matches" && (
          <>
            <NotifBanner username={username} />
            <PrizeBanner matches={matches} predictions={predictions} />

            <div className="grid grid-cols-3 gap-1 mb-1">
              {[
                ["toBet", "Matchs à pronostiquer"],
                ["predicted", "Matchs pronostiqués"],
                ["closed", "Matchs clos"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setMatchFilter(key)}
                  style={{
                    color: matchFilter === key ? COLORS.ink : COLORS.paperDim,
                    background: matchFilter === key ? COLORS.teal : "transparent",
                    border: matchFilter === key ? "none" : `1px solid ${COLORS.line}`,
                    boxShadow: matchFilter === key ? "0 2px 6px rgba(61,139,219,0.4)" : "none",
                  }}
                  className="relative rounded py-1.5 px-1 text-[11px] font-medium leading-tight"
                >
                  {label}
                  {key === "toBet" && matchesToBetCount > 0 && (
                    <span
                      style={{ background: COLORS.red, color: COLORS.paper }}
                      className="absolute -top-1 -right-1 h-4 min-w-4 px-1 rounded-full text-[9px] font-bold flex items-center justify-center"
                    >
                      {matchesToBetCount}
                    </span>
                  )}
                  {key === "predicted" && matchesPredictedCount > 0 && (
                    <span
                      style={{ background: COLORS.red, color: COLORS.paper }}
                      className="absolute -top-1 -right-1 h-4 min-w-4 px-1 rounded-full text-[9px] font-bold flex items-center justify-center"
                    >
                      {matchesPredictedCount}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {(() => {
              if (matchFilter === "closed") {
                const closedMatches = matches
                  .filter((m) => m.status === "finished" || isLocked(m))
                  .sort((a, b) => new Date(b.date) - new Date(a.date));

                return closedMatches.length === 0 ? (
                  <EmptyState text="Aucun match clos pour l'instant." />
                ) : (
                  <Section title="Matchs clos">
                    {closedMatches.map((m) =>
                      m.status === "finished" ? (
                        <FinishedCard key={m.id} match={m} predictions={predictions} username={username} />
                      ) : (
                        <MatchCard
                          key={m.id}
                          match={m}
                          locked
                          now={now}
                          myPred={myPrediction(m.id)}
                          failedPred={failedPredictions[`${m.id}__${username}`]}
                          bettorsNames={Object.entries(predictions)
                            .filter(([key]) => key.startsWith(`${m.id}__`))
                            .map(([key]) => key.split("__")[1])}
                          onSubmit={(h, a) => submitPrediction(m.id, h, a)}
                        />
                      )
                    )}
                  </Section>
                );
              }

              const visibleUpcoming = upcoming.filter((m) =>
                matchFilter === "predicted" ? !isLocked(m) && myPrediction(m.id) : !isLocked(m) && !myPrediction(m.id)
              );

              return visibleUpcoming.length === 0 ? (
                <EmptyState
                  text={
                    matchFilter === "predicted"
                      ? "Tu n'as encore rien pronostiqué."
                      : "Aucun match à pronostiquer pour l'instant."
                  }
                />
              ) : (
                <Section title={matchFilter === "predicted" ? "Matchs pronostiqués" : "Matchs à pronostiquer"}>
                  {visibleUpcoming.map((m) => (
                    <MatchCard
                      key={m.id}
                      match={m}
                      locked={false}
                      now={now}
                      myPred={myPrediction(m.id)}
                      failedPred={failedPredictions[`${m.id}__${username}`]}
                      bettorsNames={Object.entries(predictions)
                        .filter(([key]) => key.startsWith(`${m.id}__`))
                        .map(([key]) => key.split("__")[1])}
                      onSubmit={(h, a) => submitPrediction(m.id, h, a)}
                    />
                  ))}
                </Section>
              );
            })()}
          </>
        )}

        {tab === "leaderboard" && (
          <Section title="Classement" titleColor={COLORS.amber}>
            <button
              onClick={() => setShowLeaderboardModal(true)}
              style={{ color: COLORS.ink, background: COLORS.teal, boxShadow: "0 2px 6px rgba(61,139,219,0.4)" }}
              className="w-full rounded py-2 text-sm font-medium active:scale-95"
            >
              Voir le classement général
            </button>
          </Section>
        )}

        {tab === "messages" && (
          <Section title="Messages" titleColor={COLORS.amber}>
            <div
              ref={messagesListRef}
              style={{
                background: COLORS.ink2,
                border: `1px solid ${COLORS.line}`,
                height: "calc(100dvh - 380px)",
                minHeight: 240,
              }}
              className="rounded p-3 overflow-y-auto space-y-2"
            >
              {messages.length === 0 && (
                <p style={{ color: COLORS.paperDim }} className="text-sm text-center mt-6">
                  Aucun message pour l'instant. Écris le premier !
                </p>
              )}
              {messages.map((m) => {
                const mine = m.username === username;
                return (
                  <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                    <div
                      style={{
                        background: mine ? COLORS.line : COLORS.ink,
                        border: `1px solid ${COLORS.line}`,
                        opacity: String(m.id).startsWith("tmp-") ? 0.6 : 1,
                      }}
                      className="max-w-[85%] rounded px-3 py-2"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span style={{ color: COLORS.amber }} className="text-xs font-bold">
                          {m.username}
                        </span>
                        <span className="flex items-center gap-2">
                          <span style={{ color: COLORS.paperDim }} className="text-[10px] tabular-nums">
                            {fmtTime(m.created_at)}
                          </span>
                          {mine && !String(m.id).startsWith("tmp-") && (
                            <button
                              onClick={() => removeMessage(m.id)}
                              style={{ color: COLORS.paperDim }}
                              aria-label="Supprimer mon message"
                            >
                              <X size={11} />
                            </button>
                          )}
                        </span>
                      </div>
                      <div style={{ color: COLORS.paper }} className="text-sm break-words whitespace-pre-wrap">
                        {m.content}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage();
              }}
              className="flex gap-2 mt-2"
            >
              <input
                value={newMessageInput}
                onChange={(e) => setNewMessageInput(e.target.value)}
                maxLength={500}
                placeholder="Écris un message…"
                style={{ background: COLORS.ink2, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
                className="flex-1 min-w-0 rounded px-3 py-2 text-sm outline-none"
              />
              <button
                type="submit"
                disabled={!newMessageInput.trim()}
                style={{
                  background: newMessageInput.trim() ? COLORS.amber : COLORS.line,
                  color: newMessageInput.trim() ? COLORS.ink : COLORS.paperDim,
                  boxShadow: newMessageInput.trim() ? AMBER_SHADOW : "none",
                }}
                className="rounded px-3 flex items-center justify-center active:scale-95"
                aria-label="Envoyer le message"
              >
                <Send size={16} />
              </button>
            </form>
          </Section>
        )}

        {tab === "admin" && !adminOn && (
          <div style={{ background: COLORS.ink2, border: `1px solid ${COLORS.line}`, boxShadow: CARD_SHADOW }} className="rounded p-5">
            <div className="flex items-center gap-2 mb-3">
              <Shield size={16} color={COLORS.amber} />
              <div style={{ color: COLORS.paper }} className="font-medium text-sm">
                Accès administrateur
              </div>
            </div>
            <div className="relative mb-2">
              <input
                type={showAdminInput ? "text" : "password"}
                value={adminInput}
                onChange={(e) => {
                  setAdminInput(e.target.value);
                  setAdminError(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    if (adminInput === ADMIN_PASS) setAdminOn(true);
                    else setAdminError(true);
                  }
                }}
                placeholder="Code admin"
                style={{ background: COLORS.ink, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
                className="w-full rounded px-3 py-2 pr-10 outline-none"
              />
              <button
                type="button"
                onClick={() => setShowAdminInput((v) => !v)}
                style={{ color: COLORS.paperDim }}
                className="absolute right-2 top-1/2 -translate-y-1/2"
                aria-label={showAdminInput ? "Masquer le code" : "Afficher le code"}
              >
                {showAdminInput ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
            {adminError && (
              <div style={{ color: COLORS.red }} className="text-xs mb-2">
                Code incorrect.
              </div>
            )}
            <button
              onClick={() => {
                if (adminInput === ADMIN_PASS) setAdminOn(true);
                else setAdminError(true);
              }}
              style={{ background: COLORS.amber, color: COLORS.ink, boxShadow: AMBER_SHADOW }}
              className="active:scale-95 w-full rounded py-2 font-semibold text-sm"
            >
              Déverrouiller
            </button>
            <p style={{ color: COLORS.paperDim }} className="text-xs mt-3">
              Réservé à la personne qui gère les matchs et saisit les résultats.
            </p>
          </div>
        )}

        {tab === "admin" && adminOn && (
          <>
            <Section title="Licenciés inscrits" titleColor={COLORS.amber}>
              <div style={{ background: COLORS.ink2, border: `1px solid ${COLORS.line}`, boxShadow: CARD_SHADOW }} className="rounded p-4">
                <div className="flex items-center gap-2 mb-2">
                  <Users size={14} color={COLORS.amber} />
                  <span style={{ color: COLORS.paper }} className="text-sm font-medium">
                    {allLicencies.length} licencié{allLicencies.length > 1 ? "s" : ""}
                  </span>
                </div>
                {allLicencies.length === 0 ? (
                  <p style={{ color: COLORS.paperDim }} className="text-xs">
                    Personne ne s'est encore connecté à l'appli.
                  </p>
                ) : (
                  <div style={{ border: `1px solid ${COLORS.line}` }} className="rounded overflow-hidden">
                    {allLicencies.map((name, i) => (
                      <LicencieRow
                        key={name}
                        name={name}
                        pin={userPins[name]}
                        email={userEmails[name]}
                        isLast={i === allLicencies.length - 1}
                        confirming={confirmingResetFor === name}
                        onStartReset={() => setConfirmingResetFor(name)}
                        onCancelReset={() => setConfirmingResetFor(null)}
                        onConfirmReset={() => resetPin(name)}
                        onRemove={() => removeLicencie(name)}
                        onSave={(newName, newEmail) => updateLicencie(name, newName, newEmail)}
                      />
                    ))}
                  </div>
                )}
                <p style={{ color: COLORS.paperDim }} className="text-xs mt-2">
                  Supprimer un licencié efface aussi ses pronostics déjà enregistrés.
                </p>
              </div>
            </Section>

            <Section title="Attribuer des points (classement général)" titleColor={COLORS.amber}>
              <div style={{ background: COLORS.ink2, border: `1px solid ${COLORS.line}`, boxShadow: CARD_SHADOW }} className="rounded p-4 space-y-2">
                <div className="flex gap-2">
                  <input
                    value={bonusNameInput}
                    onChange={(e) => setBonusNameInput(e.target.value)}
                    placeholder="prénom nom du licencié"
                    style={{ background: COLORS.ink, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
                    className="flex-1 rounded px-3 py-2 text-sm outline-none"
                  />
                  <input
                    value={bonusPointsInput}
                    onChange={(e) => setBonusPointsInput(e.target.value)}
                    type="number"
                    placeholder="points"
                    style={{ background: COLORS.ink, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
                    className="w-24 rounded px-3 py-2 text-sm outline-none"
                  />
                </div>
                <button
                  onClick={async () => {
                    const pts = Number(bonusPointsInput);
                    if (!bonusNameInput.trim() || !Number.isFinite(pts) || pts === 0) return;
                    await addBonusPoints(bonusNameInput, pts);
                    setBonusNameInput("");
                    setBonusPointsInput("");
                  }}
                  style={{ background: COLORS.amber, color: COLORS.ink, boxShadow: AMBER_SHADOW }}
                  className="active:scale-95 w-full rounded py-2 text-sm font-semibold flex items-center justify-center gap-1"
                >
                  <Plus size={14} /> Attribuer les points
                </button>
                <p style={{ color: COLORS.paperDim }} className="text-xs">
                  Si le licencié n'existe pas encore, il est créé automatiquement. Les points s'ajoutent uniquement au classement général (pas au classement de la semaine). Un nombre négatif retire des points.
                </p>
              </div>

              {Object.keys(bonusPoints).length > 0 && (
                <div style={{ background: COLORS.ink2, border: `1px solid ${COLORS.line}`, boxShadow: CARD_SHADOW }} className="rounded overflow-hidden mt-2">
                  {Object.entries(bonusPoints).map(([name, pts], i, arr) => (
                    <div
                      key={name}
                      style={{ borderBottom: i === arr.length - 1 ? "none" : `1px solid ${COLORS.line}` }}
                      className="flex items-center justify-between px-3 py-2"
                    >
                      <div style={{ color: COLORS.paper }} className="text-sm">
                        {name}
                      </div>
                      <div className="flex items-center gap-3">
                        <span style={{ color: COLORS.amber, fontFamily: "Oswald, sans-serif" }} className="text-sm font-semibold">
                          {pts >= 0 ? `+${pts}` : pts}
                        </span>
                        <button onClick={() => resetBonusPoints(name)} style={{ color: COLORS.red }} aria-label={`Retirer les points bonus de ${name}`}>
                          <X size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Section>

            <Section title="Challenges" titleColor={COLORS.amber}>
              <div style={{ background: COLORS.ink2, border: `1px solid ${COLORS.line}`, boxShadow: CARD_SHADOW }} className="rounded p-4 space-y-2">
                <input
                  value={challengeNameInput}
                  onChange={(e) => setChallengeNameInput(e.target.value)}
                  placeholder="Nom du challenge (ex : 26-27 septembre)"
                  style={{ background: COLORS.ink, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
                  className="w-full rounded px-3 py-2 text-sm outline-none"
                />
                <div className="flex gap-2">
                  <label style={{ color: COLORS.paperDim }} className="flex-1 text-xs">
                    Début
                    <input
                      type="date"
                      value={challengeStartInput}
                      onChange={(e) => setChallengeStartInput(e.target.value)}
                      style={{ background: COLORS.ink, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
                      className="w-full rounded px-3 py-2 text-sm outline-none mt-1"
                    />
                  </label>
                  <label style={{ color: COLORS.paperDim }} className="flex-1 text-xs">
                    Fin
                    <input
                      type="date"
                      value={challengeEndInput}
                      onChange={(e) => setChallengeEndInput(e.target.value)}
                      style={{ background: COLORS.ink, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
                      className="w-full rounded px-3 py-2 text-sm outline-none mt-1"
                    />
                  </label>
                </div>
                {addChallengeError && (
                  <div style={{ color: COLORS.red }} className="text-xs">
                    Renseigne un nom et une plage de dates valide (la fin ne peut pas précéder le début).
                  </div>
                )}
                <button
                  onClick={addChallenge}
                  style={{ background: COLORS.teal, color: COLORS.paper, boxShadow: "0 2px 8px rgba(61,139,219,0.3)" }}
                  className="w-full rounded py-2 text-sm font-semibold flex items-center justify-center gap-1 active:scale-95"
                >
                  <Plus size={14} /> Ajouter le challenge
                </button>
              </div>

              {challenges.length > 0 && (
                <div style={{ background: COLORS.ink2, border: `1px solid ${COLORS.line}`, boxShadow: CARD_SHADOW }} className="rounded overflow-hidden mt-2">
                  {challenges.map((c, i) => (
                    <div
                      key={c.id}
                      style={{ borderBottom: i === challenges.length - 1 ? "none" : `1px solid ${COLORS.line}` }}
                      className="flex items-center justify-between px-3 py-2"
                    >
                      <div>
                        <div style={{ color: COLORS.paper }} className="text-sm">
                          {c.name}
                        </div>
                        <div style={{ color: COLORS.paperDim }} className="text-xs">
                          {fmtDay(c.start_date)} → {fmtDay(c.end_date)}
                        </div>
                        {notifyResult?.id === c.id && (
                          <div style={{ color: notifyResult.ok ? COLORS.green : COLORS.red }} className="text-xs">
                            {notifyResult.ok ? "Notification envoyée." : "L'envoi de la notification a échoué."}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        {confirmingNotifyFor === c.id ? (
                          <div className="flex items-center gap-2 text-xs">
                            <span style={{ color: COLORS.paperDim }}>Envoyer à tous ?</span>
                            <button onClick={() => notifyChallenge(c)} style={{ color: COLORS.amber }} className="font-semibold underline">
                              Oui
                            </button>
                            <button onClick={() => setConfirmingNotifyFor(null)} style={{ color: COLORS.paperDim }} className="underline">
                              Non
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => {
                              setNotifyResult(null);
                              setConfirmingNotifyFor(c.id);
                            }}
                            style={{ color: COLORS.amber, border: `1px solid ${COLORS.amber}` }}
                            className="text-xs px-2 py-0.5 rounded"
                          >
                            Notifier
                          </button>
                        )}
                        <button onClick={() => removeChallenge(c.id)} style={{ color: COLORS.red }} aria-label={`Supprimer le challenge ${c.name}`}>
                          <X size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Section>

            <Section title="Ajouter un match" titleColor={COLORS.amber}>
              <div style={{ background: COLORS.ink2, border: `1px solid ${COLORS.line}`, boxShadow: CARD_SHADOW }} className="rounded p-4 space-y-2">
                <div className="flex gap-2">
                  <input
                    value={newHome}
                    onChange={(e) => setNewHome(e.target.value)}
                    placeholder="Équipe recevante"
                    style={{ background: COLORS.ink, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
                    className="flex-1 rounded px-3 py-2 text-sm outline-none"
                  />
                  <input
                    value={newAway}
                    onChange={(e) => setNewAway(e.target.value)}
                    placeholder="Équipe visiteuse"
                    style={{ background: COLORS.ink, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
                    className="flex-1 rounded px-3 py-2 text-sm outline-none"
                  />
                </div>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  style={{ background: COLORS.ink, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
                  className="w-full rounded px-3 py-2 text-sm outline-none"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  type="datetime-local"
                  value={newDate}
                  onChange={(e) => setNewDate(e.target.value)}
                  style={{ background: COLORS.ink, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
                  className="w-full rounded px-3 py-2 text-sm outline-none"
                />
                {addMatchError && (
                  <div style={{ color: COLORS.red }} className="text-xs">
                    Renseigne les deux équipes et la date/heure avant d'ajouter le match.
                  </div>
                )}
                <button
                  onClick={addMatch}
                  style={{ background: COLORS.teal, color: COLORS.paper, boxShadow: "0 2px 8px rgba(61,139,219,0.3)" }}
                  className="w-full rounded py-2 text-sm font-semibold flex items-center justify-center gap-1 active:scale-95"
                >
                  <Plus size={14} /> Ajouter le match
                </button>
              </div>
            </Section>

            <Section title="Matchs à venir" titleColor={COLORS.amber}>
              {upcoming.length === 0 && <EmptyState text="Aucun match à venir." />}
              {upcoming.map((m) => (
                <AdminMatchRow key={m.id} match={m} onResult={setResult} onRemove={removeMatch} onEdit={editMatch} />
              ))}
            </Section>

            <Section title="Matchs terminés" titleColor={COLORS.amber}>
              {finished.length === 0 && <EmptyState text="Aucun résultat saisi." />}
              {finished.map((m) => (
                <div
                  key={m.id}
                  style={{ background: COLORS.ink2, border: `1px solid ${COLORS.line}`, boxShadow: CARD_SHADOW }}
                  className="rounded p-3 flex items-center justify-between mb-2"
                >
                  <div style={{ color: COLORS.paper }} className="text-sm">
                    {m.home} <span style={{ color: COLORS.amber }} className="font-semibold tabular-nums">{m.scoreH} - {m.scoreA}</span> {m.away}
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => reopenMatch(m.id)} style={{ color: COLORS.paperDim }} className="text-xs underline">
                      Rouvrir
                    </button>
                    <button onClick={() => removeMatch(m.id)} style={{ color: COLORS.red }} className="text-xs underline">
                      Supprimer
                    </button>
                  </div>
                </div>
              ))}
            </Section>
          </>
        )}
      </div>

      {showOctobreRose && (
        <div
          onClick={() => setShowOctobreRose(false)}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)", zIndex: 80 }}
          className="flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Octobre Rose"
            style={{ background: COLORS.ink2, border: `1px solid ${COLORS.line}`, boxShadow: CARD_SHADOW }}
            className="relative w-full max-w-sm rounded p-4"
          >
            <button
              onClick={() => setShowOctobreRose(false)}
              style={{ color: COLORS.paperDim }}
              className="absolute top-2 right-2 p-1 z-10"
              aria-label="Fermer"
            >
              <X size={18} />
            </button>
            <img src="/octobre-rose.png" alt="PLCHB mobilisé pour Octobre Rose" className="w-full rounded" />
          </div>
        </div>
      )}

      {showPrizePopup && <PrizePopup onClose={() => setShowPrizePopup(false)} />}

      {showChallengeAnnouncement && (
        <div
          onClick={closeChallengeAnnouncement}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 80 }}
          className="flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Challenge 26-27 septembre"
            style={{ background: COLORS.ink2, border: `1px solid ${COLORS.line}`, boxShadow: CARD_SHADOW }}
            className="w-full max-w-sm rounded p-6 text-center"
          >
            <div style={{ fontFamily: "Oswald, sans-serif", color: COLORS.amber }} className="text-2xl font-bold mb-3">
              🏆 Challenge 26-27 septembre
            </div>
            <p style={{ color: COLORS.paper }} className="text-sm mb-5">
              12 matchs à pronostiquer ce week-end ! Termine dans le top 3 du classement de ce challenge pour remporter ton lot.
            </p>
            <button
              onClick={closeChallengeAnnouncement}
              style={{ background: COLORS.amber, color: COLORS.ink, boxShadow: AMBER_SHADOW }}
              className="active:scale-95 w-full rounded py-2 text-sm font-semibold"
            >
              C'est parti !
            </button>
          </div>
        </div>
      )}

      {showLeaderboardModal && (
        <div
          onClick={() => setShowLeaderboardModal(false)}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 60 }}
          className="flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: COLORS.paper, border: "1px solid #E2E2E2", boxShadow: "0 8px 32px rgba(0,0,0,0.3)" }}
            className="w-[95vw] max-w-3xl rounded p-6 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between mb-3">
              <div style={{ fontFamily: "Oswald, sans-serif", color: COLORS.ink }} className="text-2xl font-semibold">
                Classement général
              </div>
              <button
                onClick={() => setShowLeaderboardModal(false)}
                style={{ color: COLORS.ink }}
                aria-label="Fermer le classement"
              >
                <X size={18} />
              </button>
            </div>

            <button
              onClick={() => window.print()}
              style={{ color: "#6B7280", border: "1px solid #E2E2E2" }}
              className="no-print w-full flex items-center justify-center gap-1.5 text-xs py-1.5 rounded mb-1"
            >
              <Download size={13} />
              Télécharger le classement général en PDF
            </button>

            <div className="print-leaderboard">
              <div style={{ fontFamily: "Oswald, sans-serif", color: COLORS.ink }} className="text-base font-semibold mb-2">
                Classement général — PLCHB Pronostic
              </div>
              {leaderboard.length === 0 ? (
                <EmptyState text="Le classement apparaîtra dès qu'un match sera terminé et pronostiqué." />
              ) : (
                <div style={{ background: "#FFFFFF", border: "1px solid #E2E2E2" }} className="rounded overflow-hidden">
                  {leaderboard.map((row, i) => (
                    <div
                      key={row.user}
                      style={{
                        borderBottom: i === leaderboard.length - 1 ? "none" : "1px solid #E2E2E2",
                        background: COLORS.paper,
                      }}
                      className="flex items-center px-4 py-3 gap-3"
                    >
                      <div
                        style={{
                          width: 32,
                          height: 40,
                          position: "relative",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        {i === 0 && row.eligible && (
                          <Crown
                            size={16}
                            color="#B8860B"
                            style={{ position: "absolute", top: -8, left: "50%", transform: "translateX(-50%)" }}
                          />
                        )}
                        <span
                          style={{ fontFamily: "Oswald, sans-serif", color: !row.eligible ? "#9CA3AF" : COLORS.ink }}
                          className="text-lg font-semibold"
                        >
                          {!row.eligible ? "—" : i + 1}
                        </span>
                      </div>
                      <div className="flex-1">
                        <div style={{ color: COLORS.ink }} className="font-medium text-sm">
                          {row.user}
                        </div>
                        <div style={{ color: "#6B7280" }} className="text-xs">
                          {row.played} pronostic{row.played > 1 ? "s" : ""} · {row.exact} exact{row.exact > 1 ? "s" : ""}
                          {row.bonus ? ` · ${row.bonus >= 0 ? `+${row.bonus}` : row.bonus} bonus` : ""}
                        </div>
                        {!row.eligible && (
                          <div style={{ color: "#C2410C" }} className="text-xs">
                            Il manque {SEASON_MIN_PLAYED - row.played} match{SEASON_MIN_PLAYED - row.played > 1 ? "s" : ""} avant d'être classé
                          </div>
                        )}
                      </div>
                      <div style={{ minWidth: 90, whiteSpace: "nowrap" }} className="shrink-0 text-right">
                        <div>
                          <span
                            style={{ fontFamily: "Oswald, sans-serif", color: row.eligible ? COLORS.ink : "#6B7280" }}
                            className="text-lg font-semibold tabular-nums"
                          >
                            {row.ratio.toFixed(3)}
                          </span>
                          <span style={{ color: "#6B7280", fontSize: "0.7em" }} className="ml-1">
                            pts/match
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <p style={{ color: "#6B7280" }} className="text-xs mt-3">
                Barème : score exact = 10 pts · bon vainqueur et bonne différence de buts = 5 pts · bon vainqueur = 2 pts · pronostic faux = 0 pt.
              </p>
              <div
                style={{ background: COLORS.ink, border: `1px solid ${COLORS.line}` }}
                className="no-print rounded p-3 mt-3"
              >
                <div style={{ color: COLORS.paper }} className="text-xs font-semibold mb-1">
                  Comment est calculé ce classement ?
                </div>
                <p style={{ color: COLORS.paperDim }} className="text-xs leading-relaxed">
                  Le classement général se base sur le RATIO entre tes points gagnés et ton nombre total de pronostics faits (points ÷ matchs pronostiqués), pas sur le total de points brut. Il faut avoir pronostiqué au moins 50 matchs pour apparaître dans le classement principal. En dessous de 50 matchs, tu apparais en bas de liste avec ton ratio actuel, et le nombre de pronostics qu'il te manque pour être classé.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* bande boutique du club */}
      {showShopBanner && (
        <a
          href="https://www.helloasso.com/associations/plaisir-les-clayes-handball/boutiques/boutique-plaisir-les-clayes-hb"
          target="_blank"
          rel="noopener noreferrer"
          style={{ background: COLORS.amber, borderTop: `1px solid ${COLORS.line}`, paddingBottom: "calc(0.875rem + env(safe-area-inset-bottom))" }}
          className="fixed bottom-0 left-0 right-0 flex items-center justify-center pt-3.5"
        >
          <span style={{ fontFamily: "Oswald, sans-serif", color: COLORS.ink, letterSpacing: "0.04em" }} className="text-sm font-semibold uppercase">
            Ici, votre boutique du club
          </span>
        </a>
      )}
    </div>
  );
}

function Section({ title, titleColor = COLORS.paperDim, children }) {
  return (
    <div>
      <div
        style={{ fontFamily: "Oswald, sans-serif", color: titleColor, letterSpacing: "0.08em" }}
        className="text-[11px] uppercase mb-2"
      >
        {title}
      </div>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function NotifBanner({ username }) {
  const supported = typeof Notification !== "undefined";
  const [permission, setPermission] = useState(supported ? Notification.permission : "unsupported");
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(`${NS}:notifDismissed`) === "true");

  if (!supported || permission !== "default" || dismissed) return null;

  const handleEnable = async () => {
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result === "granted") await subscribeToPush(username);
    } catch {
      /* ignore */
    }
  };

  const handleDismiss = () => {
    localStorage.setItem(`${NS}:notifDismissed`, "true");
    setDismissed(true);
  };

  return (
    <div style={{ background: COLORS.ink2, border: `1px solid ${COLORS.line}`, boxShadow: CARD_SHADOW }} className="rounded p-3 flex items-center justify-between gap-3">
      <div style={{ color: COLORS.paper }} className="text-xs">
        Active les alertes pour être prévenu dès qu'un nouveau match est ajouté.
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={handleEnable}
          style={{ background: COLORS.amber, color: COLORS.ink, boxShadow: AMBER_SHADOW }}
          className="active:scale-95 text-xs font-semibold px-3 py-1.5 rounded"
        >
          Activer
        </button>
        <button onClick={handleDismiss} style={{ color: COLORS.paperDim }} className="p-1">
          <X size={14} />
        </button>
      </div>
    </div>
  );
}

function PrizeBanner({ matches, predictions }) {
  if (new Date() >= PRIZE_BANNER_END) return null;

  const prizeMatch = matches.find((m) => {
    const d = new Date(m.date);
    return d.getFullYear() === 2026 && d.getMonth() === 7 && d.getDate() === 29;
  });

  const winners =
    prizeMatch && prizeMatch.status === "finished" && prizeMatch.scoreH != null && prizeMatch.scoreA != null
      ? Object.entries(predictions)
          .filter(
            ([key, pred]) =>
              key.startsWith(`${prizeMatch.id}__`) && pred.h === prizeMatch.scoreH && pred.a === prizeMatch.scoreA
          )
          .map(([key]) => key.split("__")[1])
      : [];

  return (
    <div style={{ background: COLORS.ink2, border: `1px solid ${COLORS.amber}` }} className="rounded p-4">
      <div className="flex items-center gap-3">
        <img
          src="/sweat-lot-29-aout.jpg"
          alt="Sweat à capuche noir Hummel, mis en jeu comme lot pour le match du 29 août"
          style={{ background: COLORS.paper }}
          className="h-20 w-20 rounded object-cover shrink-0"
        />
        <div className="flex-1 min-w-0">
          <div style={{ fontFamily: "Oswald, sans-serif", color: COLORS.amber, letterSpacing: "0.06em" }} className="text-[11px] uppercase font-semibold">
            {winners.length > 0 ? "Sweat Hummel gagné !" : "À gagner : un sweat Hummel"}
          </div>
          <div style={{ color: COLORS.paperDim }} className="text-xs mt-1 leading-snug">
            Coupe de France — USDV Handball – PLCHB
            <br />
            Samedi 29 août – 19h00
          </div>
        </div>
      </div>
      <div style={{ borderTop: `1px solid ${COLORS.line}` }} className="mt-3 pt-2 flex items-center justify-between gap-2">
        {winners.length > 0 ? (
          <div style={{ color: COLORS.amber }} className="text-xs font-semibold">
            Bravo à {winners.join(" et ")} !
          </div>
        ) : (
          <>
            <div style={{ color: COLORS.paper }} className="text-xs">
              Trouvez le <strong>score exact</strong> et le sweat est pour vous.
            </div>
            <div style={{ color: COLORS.paperDim }} className="text-[10px] whitespace-nowrap">
              Tailles : 176, 164, 152
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function PrizePopup({ onClose }) {
  return (
    <div
      onClick={onClose}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)", zIndex: 70 }}
      className="flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Trois sweats Hummel à gagner"
        style={{ background: COLORS.ink2, border: `1px solid ${COLORS.amber}` }}
        className="relative w-full max-w-sm rounded p-5 max-h-[92vh] overflow-y-auto text-center"
      >
        <button onClick={onClose} style={{ color: COLORS.paperDim }} className="absolute top-3 right-3 p-1" aria-label="Fermer">
          <X size={18} />
        </button>

        <div style={{ fontFamily: "Oswald, sans-serif", color: COLORS.paperDim, letterSpacing: "0.14em" }} className="text-[11px] uppercase mb-2">
          PLCHB Pronostic
        </div>
        <div style={{ fontFamily: "Oswald, sans-serif", color: COLORS.paper }} className="text-2xl font-semibold leading-tight">
          Trois sweats <span style={{ color: COLORS.amber }}>Hummel</span>
          <br />à gagner
        </div>
        <div style={{ color: COLORS.paperDim }} className="text-sm mt-2 mb-3">
          Pronostiquez et tentez de repartir avec.
        </div>

        <div
          style={{ background: COLORS.amber, color: COLORS.ink, fontFamily: "Oswald, sans-serif", letterSpacing: "0.06em" }}
          className="inline-block rounded-2xl px-4 py-1.5 text-xs font-semibold uppercase leading-snug mb-4"
        >
          Challenge pronostics du week-end du 26 et 27 septembre
        </div>

        <div style={{ background: COLORS.paper }} className="relative rounded p-3">
          <span
            style={{ background: COLORS.amber, color: COLORS.ink, fontFamily: "Oswald, sans-serif", letterSpacing: "0.08em" }}
            className="absolute top-2 left-2 rounded px-2 py-0.5 text-[10px] font-semibold uppercase"
          >
            À gagner
          </span>
          <img
            src="/sweat-lot-29-aout.jpg"
            alt="Sweat à capuche noir Hummel, mis en jeu comme lot"
            className="mx-auto max-h-64 w-full object-contain"
          />
          <div style={{ color: COLORS.ink, fontFamily: "Oswald, sans-serif", letterSpacing: "0.08em" }} className="text-[11px] uppercase mt-2">
            Hummel — Sweat à capuche
          </div>
        </div>

        <div style={{ color: COLORS.paper }} className="text-sm mt-4">
          Sois dans les <strong>trois premiers</strong> du classement du week-end et le <strong style={{ color: COLORS.amber }}>sweat</strong> est à toi.
        </div>
        <div style={{ color: COLORS.paperDim }} className="text-xs mt-1">
          3 tailles disponibles : 176, 164, 152
        </div>

        <button
          onClick={onClose}
          style={{ background: COLORS.amber, color: COLORS.ink, boxShadow: AMBER_SHADOW }}
          className="active:scale-95 w-full rounded py-2 mt-4 text-sm font-semibold"
        >
          C'est parti !
        </button>
      </div>
    </div>
  );
}

function HandExpertBanner() {
  return (
    <div
      style={{ position: "fixed", top: 4, left: 0, right: 0, background: COLORS.paper, borderBottom: `1px solid ${COLORS.line}`, zIndex: 49 }}
      className="flex items-center justify-center py-1.5"
    >
      <a href="https://www.hand-expert.fr" target="_blank" rel="noopener noreferrer" className="block py-1 -my-1">
        <img src={HAND_EXPERT_LOGO} alt="Hand Expert" className="h-9 object-contain" />
      </a>
    </div>
  );
}

function EmptyState({ text }) {
  return (
    <div style={{ background: COLORS.ink2, border: `1px dashed ${COLORS.line}`, color: COLORS.paperDim }} className="rounded p-4 text-sm">
      {text}
    </div>
  );
}

function LicencieRow({ name, pin, email, isLast, confirming, onStartReset, onCancelReset, onConfirmReset, onRemove, onSave }) {
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(name);
  const [editEmailValue, setEditEmailValue] = useState(email || "");
  const [editError, setEditError] = useState("");
  const [saving, setSaving] = useState(false);

  const startEdit = () => {
    setEditValue(name);
    setEditEmailValue(email || "");
    setEditError("");
    setIsEditing(true);
  };

  const cancelEdit = () => {
    setIsEditing(false);
    setEditValue(name);
    setEditEmailValue(email || "");
    setEditError("");
  };

  const saveEdit = async () => {
    setSaving(true);
    const result = await onSave(editValue, editEmailValue);
    setSaving(false);
    if (result?.error) {
      setEditError(result.error);
    } else {
      setIsEditing(false);
      setEditError("");
    }
  };

  return (
    <div
      style={{ background: COLORS.ink, borderBottom: isLast ? "none" : `1px solid ${COLORS.line}` }}
      className="flex items-center justify-between gap-2 px-3 py-2"
    >
      {isEditing ? (
        <div className="min-w-0 flex-1 space-y-1">
          <input
            value={editValue}
            onChange={(e) => {
              setEditValue(e.target.value);
              setEditError("");
            }}
            onKeyDown={(e) => e.key === "Enter" && saveEdit()}
            autoFocus
            style={{ background: COLORS.ink2, color: COLORS.paper, border: `1px solid ${COLORS.line}`, textTransform: "lowercase" }}
            className="w-full rounded px-2 py-1 text-sm outline-none"
          />
          <input
            type="email"
            value={editEmailValue}
            onChange={(e) => {
              setEditEmailValue(e.target.value);
              setEditError("");
            }}
            onKeyDown={(e) => e.key === "Enter" && saveEdit()}
            placeholder="Email"
            style={{ background: COLORS.ink2, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
            className="w-full rounded px-2 py-1 text-sm outline-none"
          />
          {editError && (
            <div style={{ color: COLORS.red }} className="text-xs">
              {editError}
            </div>
          )}
        </div>
      ) : (
        <div className="min-w-0">
          <div style={{ color: COLORS.paper }} className="text-sm truncate">
            {name}
          </div>
          <div style={{ color: COLORS.paperDim, fontFamily: "Oswald, sans-serif" }} className="text-xs tracking-wide">
            {pin ? `Code : ${pin}` : "Pas encore de code"}
          </div>
          <div style={{ color: COLORS.paperDim }} className="text-xs truncate">
            {email || "Pas d'email renseigné"}
          </div>
        </div>
      )}
      <div className="flex items-center gap-2 shrink-0">
        {isEditing ? (
          <>
            <button onClick={saveEdit} disabled={saving} style={{ color: COLORS.green }} aria-label="Enregistrer" className="flex items-center">
              <Check size={14} />
            </button>
            <button onClick={cancelEdit} style={{ color: COLORS.paperDim }} aria-label="Annuler" className="flex items-center">
              <X size={14} />
            </button>
          </>
        ) : confirming ? (
          <>
            <span style={{ color: COLORS.paperDim }} className="text-xs">
              Confirmer ?
            </span>
            <button onClick={onConfirmReset} style={{ color: COLORS.green }} className="text-xs font-semibold underline">
              Oui
            </button>
            <button onClick={onCancelReset} style={{ color: COLORS.paperDim }} className="text-xs underline">
              Annuler
            </button>
          </>
        ) : (
          <>
            {pin && (
              <button onClick={onStartReset} style={{ color: COLORS.teal }} className="text-xs underline">
                Réinitialiser le code
              </button>
            )}
            <button onClick={startEdit} style={{ color: COLORS.teal }} aria-label={`Modifier ${name}`} className="flex items-center">
              <Pencil size={14} />
            </button>
            <button onClick={onRemove} style={{ color: COLORS.red }} aria-label={`Supprimer ${name}`} className="flex items-center">
              <X size={14} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function MatchCard({ match, locked, now, myPred, failedPred, bettorsNames, onSubmit }) {
  const [h, setH] = useState(failedPred?.h ?? myPred?.h ?? "");
  const [a, setA] = useState(failedPred?.a ?? myPred?.a ?? "");
  const bettorsCount = bettorsNames.length;
  const countdown = !locked ? getCountdown(new Date(match.date), now) : null;

  // Après un échec, on garde à l'écran le score saisi pour pouvoir le revalider.
  const sourceH = failedPred?.h ?? myPred?.h;
  const sourceA = failedPred?.a ?? myPred?.a;

  // On ne resynchronise les cases que si le score change réellement : chaque rafraîchissement
  // recrée l'objet myPred, ce qui effacerait une saisie en cours.
  useEffect(() => {
    if (sourceH !== undefined && sourceA !== undefined) {
      setH(sourceH);
      setA(sourceA);
    }
  }, [sourceH, sourceA]);

  const isSaved = myPred && h !== "" && a !== "" && Number(h) === myPred.h && Number(a) === myPred.a;

  return (
    <div style={{ background: COLORS.ink2, border: `1px solid ${COLORS.line}`, boxShadow: CARD_SHADOW }} className="rounded p-4 transition-all duration-200 sm:hover:-translate-y-0.5">
      <div className="flex items-start justify-between mb-2">
        <div>
          <div style={{ color: COLORS.paper }} className="text-xs">
            {fmtDate(match.date)}
          </div>
          {countdown && (
            <div style={{ color: COLORS.amber }} className="text-xs mt-0.5 flex items-center gap-1">
              <Clock size={11} /> {countdown}
            </div>
          )}
        </div>
        <CategoryBadge category={match.category} />
      </div>
      <div className="flex items-center gap-2">
        <div style={{ color: COLORS.paper }} className="flex-1 text-sm font-medium">
          {match.home}
        </div>
        <ScoreInput value={h} onChange={setH} disabled={locked} />
        <span style={{ color: COLORS.paperDim }}>-</span>
        <ScoreInput value={a} onChange={setA} disabled={locked} />
        <div style={{ color: COLORS.paper }} className="flex-1 text-sm font-medium text-right">
          {match.away}
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between">
        {failedPred ? (
          <div role="alert" style={{ color: COLORS.amber }} className="text-xs font-semibold">
            Pronostic non enregistré, réessaie
          </div>
        ) : locked ? (
          <div style={{ color: COLORS.paperDim }} className="text-xs flex items-center gap-1">
            <Lock size={12} /> Pronostics clos
          </div>
        ) : (
          <div style={{ color: COLORS.paperDim }} className="text-xs">
            {myPred ? "Pronostic enregistré" : "Pas encore de pronostic"}
          </div>
        )}
        {!locked && (
          <button
            onClick={() => onSubmit(h, a)}
            disabled={h === "" || a === ""}
            style={{
              background: h === "" || a === "" ? COLORS.line : isSaved ? COLORS.green : COLORS.amber,
              color: h === "" || a === "" ? COLORS.paperDim : isSaved ? COLORS.paper : COLORS.ink,
              boxShadow: h === "" || a === "" ? "none" : isSaved ? "0 2px 8px rgba(51,165,84,0.3)" : AMBER_SHADOW,
            }}
            className="rounded px-3 py-1.5 text-xs font-semibold flex items-center gap-1 active:scale-95"
          >
            <Check size={13} /> {isSaved ? "Validé" : "Valider"}
          </button>
        )}
      </div>
      {bettorsCount > 0 ? (
        <details className="mt-2">
          <summary style={{ color: COLORS.paperDim }} className="text-xs cursor-pointer flex items-center gap-1">
            <Users size={12} />
            {bettorsCount} licencié{bettorsCount > 1 ? "s ont" : " a"} déjà parié
          </summary>
          <div className="mt-2 space-y-1">
            {bettorsNames.map((bettor) => (
              <span key={bettor} style={{ color: COLORS.amber }} className="font-bold text-xs block">
                {bettor}
              </span>
            ))}
          </div>
        </details>
      ) : (
        <div style={{ color: COLORS.paperDim }} className="mt-2 text-xs flex items-center gap-1">
          <Users size={12} />
          Personne n'a encore parié
        </div>
      )}
    </div>
  );
}

function CategoryBadge({ category }) {
  if (!category) return null;
  return (
    <span
      style={{
        color: COLORS.amber,
        border: `1px solid ${COLORS.amber}`,
        fontFamily: "Oswald, sans-serif",
        letterSpacing: "0.04em",
      }}
      className="text-[11px] uppercase px-2 py-0.5 rounded-full"
    >
      {category}
    </span>
  );
}

function ScoreInput({ value, onChange, disabled }) {
  return (
    <input
      type="number"
      min="0"
      inputMode="numeric"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value === "" ? "" : Math.max(0, Number(e.target.value)))}
      style={{
        background: COLORS.ink,
        color: COLORS.paper,
        border: `1px solid ${COLORS.amber}`,
        fontFamily: "Oswald, sans-serif",
        letterSpacing: "-0.01em",
        opacity: disabled ? 0.5 : 1,
        textAlign: "center",
      }}
      className="w-12 text-center rounded py-1.5 text-lg font-semibold tabular-nums outline-none"
    />
  );
}

function FinishedCard({ match, predictions, username }) {
  const myKey = `${match.id}__${username}`;
  const mine = predictions[myKey];
  const myPts = mine ? computePoints(mine.h, mine.a, match.scoreH, match.scoreA) : null;

  const others = Object.entries(predictions)
    .filter(([key]) => key.startsWith(`${match.id}__`))
    .map(([key, pred]) => {
      const user = key.split("__")[1];
      return { user, pred, pts: computePoints(pred.h, pred.a, match.scoreH, match.scoreA) };
    })
    .sort((a, b) => b.pts - a.pts);

  return (
    <div style={{ background: COLORS.ink2, border: `1px solid ${COLORS.line}`, boxShadow: CARD_SHADOW }} className="rounded p-4 transition-all duration-200 sm:hover:-translate-y-0.5">
      <div className="flex items-center justify-between mb-2">
        <div style={{ color: COLORS.paper }} className="text-xs">
          {fmtDate(match.date)}
        </div>
        <CategoryBadge category={match.category} />
      </div>
      <div className="flex items-center gap-2 mb-3">
        <div style={{ color: COLORS.paper }} className="flex-1 text-sm font-medium">
          {match.home}
        </div>
        <div style={{ fontFamily: "Oswald, sans-serif", color: COLORS.amber, letterSpacing: "-0.01em" }} className="text-2xl font-semibold tabular-nums">
          {match.scoreH} - {match.scoreA}
        </div>
        <div style={{ color: COLORS.paper }} className="flex-1 text-sm font-medium text-right">
          {match.away}
        </div>
      </div>

      {mine && (
        <div style={{ background: "rgba(255,176,32,0.08)", border: `1px solid ${COLORS.line}` }} className="rounded p-2 mb-2 flex items-center justify-between">
          <span style={{ color: COLORS.paper }} className="text-xs">
            Ton pronostic : {mine.h} - {mine.a}
          </span>
          <span style={{ color: COLORS.amber, fontFamily: "Oswald, sans-serif" }} className="text-sm font-semibold">
            +{myPts} pts
          </span>
        </div>
      )}

      {others.length > 0 && (
        <details>
          <summary style={{ color: COLORS.paperDim }} className="text-xs cursor-pointer flex items-center gap-1">
            <Users size={12} /> Voir tous les pronostics ({others.length})
          </summary>
          <div className="mt-2 space-y-1">
            {others.map(({ user, pred, pts }) => (
              <div key={user} className="flex items-center justify-between text-xs">
                <span style={{ color: COLORS.paperDim }}>
                  <span style={{ color: COLORS.amber }} className="font-bold">
                    {user}
                  </span>{" "}
                  · {pred.h}-{pred.a}
                </span>
                <span style={{ color: pts === 10 ? COLORS.amber : pts >= 2 ? COLORS.teal : COLORS.paperDim }}>
                  +{pts}
                </span>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

/* ---------- Onglet Accueil ---------- */

const HOME_TITLE_FONT = "'Barlow Condensed', Oswald, sans-serif";
const HOME_BODY_FONT = "Karla, Inter, sans-serif";
const HOME_MONO_FONT = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
const AVATAR_COLORS = ["#3D8BDB", "#33A554", "#E2574C", "#8E6CD1", "#C77A1F", "#1F9E94", "#C2528B"];
const ACTIVITY_LIMIT = 15;

// Niveaux du profil, selon le nombre de pronostics joués.
const PROFILE_LEVELS = [
  { min: 0, name: "Débutant" },
  { min: 20, name: "Supporter" },
  { min: 50, name: "Supporter confirmé" },
  { min: 100, name: "Expert du vestiaire" },
  { min: 200, name: "Légende du vestiaire" },
];

// Lundi (00:00) de la semaine lundi → dimanche contenant la date.
function weekStart(iso) {
  const d = new Date(iso);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

function computeProfileStats(matches, predictions, username, now) {
  const myPred = (m) => predictions[`${m.id}__${username}`];
  const weeks = new Map(); // lundi -> matchs de la semaine
  let played = 0;
  matches.forEach((m) => {
    const key = weekStart(m.date);
    if (!weeks.has(key)) weeks.set(key, []);
    weeks.get(key).push(m);
    if (myPred(m)) played += 1;
  });

  // Série : semaines complètes en remontant depuis la plus récente. Une semaine dont les matchs
  // manquants n'ont pas commencé peut encore être complétée : elle ne compte pas et ne coupe pas.
  let streak = 0;
  for (const key of [...weeks.keys()].sort((a, b) => b - a)) {
    const list = weeks.get(key);
    if (list.every(myPred)) streak += 1;
    else if (list.some((m) => !myPred(m) && (m.status === "finished" || now >= new Date(m.date)))) break;
  }

  const flawlessWeek = [...weeks.values()].some((list) => {
    const mine = list.filter(myPred);
    return (
      mine.length > 0 &&
      mine.every((m) => m.status === "finished" && myPred(m).h === m.scoreH && myPred(m).a === m.scoreA)
    );
  });

  return { played, streak, flawlessWeek };
}

function fmtRelative(iso, now) {
  const minutes = Math.floor((now - new Date(iso)) / 60000);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  if (minutes < 1440) return `il y a ${Math.floor(minutes / 60)}h`;
  return new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

// Relance `load` à l'affichage du composant et à chaque retour sur l'appli.
function useLoadOnFocus(load) {
  useEffect(() => {
    load();
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);
}

function Avatar({ name, size = 32, colored = false }) {
  const letters =
    name
      .split(/[\s-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0])
      .join("")
      .toUpperCase() || "?";
  const hash = [...name].reduce((sum, c) => sum + c.charCodeAt(0), 0);
  return (
    <div
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.38,
        fontFamily: HOME_TITLE_FONT,
        background: colored ? AVATAR_COLORS[hash % AVATAR_COLORS.length] : COLORS.ink,
        color: colored ? "#FFFFFF" : COLORS.amber,
        border: colored ? "none" : `2px solid ${COLORS.amber}`,
      }}
      className="rounded-full shrink-0 flex items-center justify-center font-bold"
    >
      {letters}
    </div>
  );
}

function HomeCard({ title, aside, background = COLORS.ink2, children }) {
  return (
    <section style={{ background, border: `1px solid ${COLORS.line}`, boxShadow: CARD_SHADOW }} className="rounded p-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h2
          style={{ fontFamily: HOME_TITLE_FONT, color: COLORS.amber, letterSpacing: "0.06em" }}
          className="text-base font-bold uppercase leading-none"
        >
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function HomeNote({ children }) {
  return (
    <p style={{ color: COLORS.paperDim }} className="text-sm">
      {children}
    </p>
  );
}

// Carte du prochain match, avec le sondage "Qui gagne ?".
function NextMatchCard({ match, now, username }) {
  const [votes, setVotes] = useState(null); // null tant que les votes ne sont pas chargés
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const requestRef = useRef(0);

  const loadVotes = useCallback(async () => {
    const request = ++requestRef.current;
    const { data, error: readError } = await supabase.from("match_polls").select("username, choice").eq("match_id", match.id);
    if (request !== requestRef.current) return; // réponse dépassée par une lecture ou un vote plus récent
    if (readError) {
      setError("Sondage indisponible pour le moment.");
      return;
    }
    setError("");
    setVotes(data || []);
  }, [match.id]);

  useLoadOnFocus(loadVotes);

  const vote = async (choice) => {
    if (saving || new Date() >= new Date(match.date)) return;
    setSaving(true);
    setError("");
    requestRef.current += 1; // ignore les lectures parties avant le vote
    const { error: writeError } = await supabase
      .from("match_polls")
      .upsert({ match_id: match.id, username, choice }, { onConflict: "match_id,username" });
    if (writeError) {
      setError("Vote non enregistré, réessaie.");
    } else {
      setVotes((prev) => [...(prev || []).filter((v) => v.username !== username), { username, choice }]);
      await loadVotes();
    }
    setSaving(false);
  };

  const totalMinutes = Math.max(0, Math.floor((new Date(match.date) - now) / 60000));
  const countdown = [
    ["jours", Math.floor(totalMinutes / 1440)],
    ["heures", Math.floor((totalMinutes % 1440) / 60)],
    ["minutes", totalMinutes % 60],
  ];
  const myVote = votes?.find((v) => v.username === username)?.choice;
  const total = votes?.length || 0;
  const homePct = total ? Math.round((votes.filter((v) => v.choice === "home").length / total) * 100) : 0;
  const sides = [
    { key: "home", name: match.home, pct: homePct },
    { key: "away", name: match.away, pct: total ? 100 - homePct : 0 },
  ];

  return (
    <HomeCard title="Prochain match" background={COLORS.ink} aside={<CategoryBadge category={match.category} />}>
      <div
        style={{ fontFamily: HOME_TITLE_FONT, fontSize: "clamp(1.125rem, 5.5vw, 1.25rem)" }}
        className="font-bold uppercase leading-tight text-center text-white [overflow-wrap:anywhere]"
      >
        {match.home} <span style={{ color: COLORS.amber }}>vs</span> {match.away}
      </div>
      <div style={{ color: COLORS.paperDim }} className="text-xs text-center mt-1">
        {fmtDate(match.date)}
      </div>

      <div className="flex gap-2 mt-3">
        {countdown.map(([label, value]) => (
          <div key={label} style={{ background: COLORS.ink2, border: `1px solid ${COLORS.line}` }} className="flex-1 min-w-0 rounded py-2 text-center">
            <div
              style={{ fontFamily: HOME_MONO_FONT, color: COLORS.amber, fontSize: "clamp(1.25rem, 7vw, 1.5rem)" }}
              className="font-bold leading-tight tabular-nums"
            >
              {String(value).padStart(2, "0")}
            </div>
            <div style={{ color: COLORS.paperDim, fontSize: "clamp(0.6875rem, 3vw, 0.75rem)" }} className="uppercase">
              {label}
            </div>
          </div>
        ))}
      </div>

      <div style={{ borderTop: `1px solid ${COLORS.line}` }} className="mt-4 pt-3">
        <div style={{ fontFamily: HOME_TITLE_FONT, letterSpacing: "0.06em" }} className="text-sm font-bold uppercase text-white mb-2">
          Qui gagne ?
        </div>

        {votes === null && !error && <HomeNote>Chargement du sondage…</HomeNote>}

        {votes !== null && !myVote && (
          <div className="flex flex-col sm:flex-row gap-2">
            {sides.map((side) => (
              <button
                key={side.key}
                onClick={() => vote(side.key)}
                disabled={saving}
                style={{ background: COLORS.amber, color: COLORS.ink, boxShadow: AMBER_SHADOW, opacity: saving ? 0.6 : 1 }}
                className="min-h-[44px] sm:flex-1 min-w-0 rounded py-2 px-3 text-sm font-bold [overflow-wrap:anywhere] active:scale-95"
              >
                {side.name}
              </button>
            ))}
          </div>
        )}

        {votes !== null && myVote && (
          <div className="space-y-2">
            {sides.map((side) => (
              <div key={side.key}>
                <div className="flex items-baseline justify-between gap-2 text-xs mb-1">
                  <span className="min-w-0 text-white [overflow-wrap:anywhere]">
                    {side.name}
                    {myVote === side.key && <span style={{ color: COLORS.amber }}> · ton vote</span>}
                  </span>
                  <span style={{ fontFamily: HOME_MONO_FONT }} className="shrink-0 tabular-nums text-white">
                    {side.pct}%
                  </span>
                </div>
                <div style={{ background: COLORS.line }} className="h-2 rounded-full overflow-hidden">
                  <div
                    style={{ width: `${side.pct}%`, background: myVote === side.key ? COLORS.amber : COLORS.paperDim }}
                    className="h-full rounded-full transition-all duration-500"
                  />
                </div>
              </div>
            ))}
            <div style={{ color: COLORS.paperDim }} className="text-xs">
              {total} licencié{total > 1 ? "s ont" : " a"} voté
            </div>
          </div>
        )}

        {error && (
          <div role="alert" style={{ color: COLORS.amber }} className="text-xs font-semibold mt-2">
            {error}
          </div>
        )}
      </div>
    </HomeCard>
  );
}

function ProfileCard({ username, played, streak }) {
  const levelIndex = PROFILE_LEVELS.reduce((found, level, i) => (played >= level.min ? i : found), 0);
  const level = PROFILE_LEVELS[levelIndex];
  const next = PROFILE_LEVELS[levelIndex + 1];
  const progress = next ? Math.round(((played - level.min) / (next.min - level.min)) * 100) : 100;

  return (
    <HomeCard title="Mon profil">
      <div className="flex flex-wrap items-center gap-3">
        <Avatar name={username} size={48} />
        <div className="flex-1 min-w-[8rem]">
          <div className="text-sm font-bold text-white [overflow-wrap:anywhere]">{username}</div>
          <div style={{ color: COLORS.amber }} className="text-xs flex items-center gap-1">
            <Star size={13} strokeWidth={1.5} aria-hidden="true" /> {level.name}
          </div>
        </div>
        <div
          style={{ border: `1px solid ${COLORS.amber}`, color: COLORS.amber }}
          className="shrink-0 whitespace-nowrap flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold"
        >
          <Flame size={13} strokeWidth={1.5} aria-hidden="true" /> série de {streak}
        </div>
      </div>
      <div
        role="progressbar"
        aria-label="Progression vers le niveau suivant"
        aria-valuenow={progress}
        aria-valuemin={0}
        aria-valuemax={100}
        style={{ background: COLORS.line }}
        className="h-2 rounded-full overflow-hidden mt-3"
      >
        <div style={{ width: `${progress}%`, background: COLORS.amber }} className="h-full rounded-full" />
      </div>
      <div style={{ color: COLORS.paperDim }} className="text-xs mt-1.5">
        {played} pronostic{played > 1 ? "s" : ""} joué{played > 1 ? "s" : ""} ·{" "}
        {next ? `${next.min - played} avant ${next.name}` : "niveau maximum atteint"}
      </div>
    </HomeCard>
  );
}

function BadgesCard({ badges }) {
  return (
    <HomeCard
      title="Mes badges"
      aside={
        <span style={{ fontFamily: HOME_MONO_FONT, color: COLORS.paperDim }} className="text-xs tabular-nums">
          {badges.filter((b) => b.unlocked).length}/{badges.length}
        </span>
      }
    >
      <ul className="flex gap-3 max-w-full overflow-x-auto overscroll-x-contain pb-1">
        {badges.map(({ label, unlocked, Icon, text }) => {
          const glyphColor = unlocked ? COLORS.ink : COLORS.paperDim;
          return (
            <li key={label} style={{ opacity: unlocked ? 1 : 0.45 }} className="relative w-20 shrink-0 flex flex-col items-center text-center">
              <div style={{ position: "relative", width: 52, height: 52 }}>
                <Shield
                  size={52}
                  strokeWidth={1}
                  color={unlocked ? COLORS.amber : COLORS.paperDim}
                  fill={unlocked ? COLORS.amber : "none"}
                  aria-hidden="true"
                />
                <span style={{ color: glyphColor }} className="absolute inset-0 flex items-center justify-center pb-1">
                  {Icon ? (
                    <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <span style={{ fontFamily: HOME_MONO_FONT }} className="text-[13px] font-bold">
                      {text}
                    </span>
                  )}
                </span>
              </div>
              <div style={{ color: unlocked ? "#FFFFFF" : COLORS.paperDim }} className="text-[11px] leading-tight mt-1">
                {label}
                <span className="sr-only">{unlocked ? " : débloqué" : " : verrouillé"}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </HomeCard>
  );
}

// Top 3 du classement saison, plus la ligne du licencié s'il n'y figure pas.
function LeaderboardPreview({ leaderboard, username, onShowAll }) {
  const myIndex = leaderboard.findIndex((row) => row.user === username);
  const rows = leaderboard.slice(0, 3).map((row, i) => ({ row, i }));
  if (myIndex >= 3) rows.push({ row: leaderboard[myIndex], i: myIndex });

  return (
    <HomeCard
      title="Classement saison"
      aside={
        <button onClick={onShowAll} style={{ color: COLORS.amber }} className="min-h-[44px] -my-3 -mr-2 px-2 text-xs font-semibold underline">
          Voir tout
        </button>
      }
    >
      {leaderboard.length === 0 ? (
        <HomeNote>Le classement apparaîtra dès qu'un match sera terminé et pronostiqué.</HomeNote>
      ) : (
        <ol className="space-y-1">
          {rows.map(({ row, i }) => {
            const mine = row.user === username;
            const missing = SEASON_MIN_PLAYED - row.played;
            return (
              <li
                key={row.user}
                style={{ background: mine ? COLORS.paper : COLORS.ink, color: mine ? COLORS.ink : "#FFFFFF" }}
                className="rounded px-3 py-2 flex items-center gap-3"
              >
                <span style={{ fontFamily: HOME_MONO_FONT }} className="w-6 text-center text-sm font-bold tabular-nums">
                  {row.eligible ? i + 1 : "—"}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium truncate">{row.user}</span>
                  {mine && !row.eligible && (
                    <span className="block text-[11px]">
                      Il manque {missing} match{missing > 1 ? "s" : ""} avant d'être classé
                    </span>
                  )}
                </span>
                <span style={{ fontFamily: HOME_MONO_FONT }} className="shrink-0 text-right leading-tight text-sm font-bold tabular-nums whitespace-nowrap">
                  {row.ratio.toFixed(3)}
                  <span className="block text-[11px] font-normal">pts/match</span>
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {leaderboard.length > 0 && myIndex < 0 && (
        <div className="mt-2">
          <HomeNote>Tu entreras au classement après ton premier match pronostiqué et terminé.</HomeNote>
        </div>
      )}
    </HomeCard>
  );
}

// Derniers pronostics de tous les licenciés (sans dévoiler les scores pariés).
function ActivityFeed({ matches, now }) {
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from("predictions")
      .select("match_id, username, updated_at")
      .order("updated_at", { ascending: false })
      .limit(ACTIVITY_LIMIT);
    setFailed(Boolean(error));
    if (!error) setRows(data || []);
  }, []);

  useLoadOnFocus(load);

  const matchById = new Map(matches.map((m) => [m.id, m]));
  const items = (rows || []).filter((row) => matchById.has(row.match_id));

  return (
    <HomeCard title="Activité du vestiaire">
      {rows === null ? (
        <HomeNote>{failed ? "Activité indisponible pour le moment." : "Chargement…"}</HomeNote>
      ) : items.length === 0 ? (
        <HomeNote>Aucun pronostic pour l'instant.</HomeNote>
      ) : (
        <ul className="space-y-3">
          {items.map((row) => {
            const match = matchById.get(row.match_id);
            return (
              <li key={`${row.match_id}__${row.username}`} className="flex items-start gap-3">
                <Avatar name={row.username} colored />
                <div className="flex-1 min-w-0">
                  <div className="text-sm text-white leading-snug [overflow-wrap:anywhere]">
                    <span style={{ color: COLORS.amber }} className="font-bold">
                      {row.username}
                    </span>{" "}
                    a pronostiqué {match.category} {match.home} vs {match.away}
                  </div>
                  <div style={{ color: COLORS.paperDim }} className="text-[11px]">
                    {fmtRelative(row.updated_at, now)}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </HomeCard>
  );
}

function HomeTab({ username, matches, predictions, leaderboard, now, onShowLeaderboard }) {
  // Les matchs arrivent triés par date : le premier à venir est le prochain.
  const nextMatch = matches.find((m) => m.status === "upcoming" && new Date(m.date) > now);
  const { played, streak, flawlessWeek } = useMemo(
    () => computeProfileStats(matches, predictions, username, now),
    [matches, predictions, username, now]
  );
  const myIndex = leaderboard.findIndex((row) => row.user === username);
  const rank = myIndex >= 0 && leaderboard[myIndex].eligible ? myIndex + 1 : 0;

  const badges = [
    { label: "Fidèle du vestiaire", unlocked: played >= 50, Icon: Heart },
    { label: "Sans faute week-end", unlocked: flawlessWeek, Icon: Check },
    { label: "Série de 5", unlocked: streak >= 5, Icon: Flame },
    { label: "Top 3 saison", unlocked: rank >= 1 && rank <= 3, Icon: Trophy },
    { label: "100 pronostics", unlocked: played >= 100, text: "100" },
    { label: "Champion saison", unlocked: rank === 1, Icon: Crown },
  ];

  return (
    // La marge négative laisse la place aux ombres des cartes avant la coupe horizontale.
    <div style={{ fontFamily: HOME_BODY_FONT }} className="-mx-4 px-4 overflow-x-hidden">
      <div className="w-full max-w-xl mx-auto space-y-4">
      {nextMatch ? (
        <NextMatchCard key={nextMatch.id} match={nextMatch} now={now} username={username} />
      ) : (
        <HomeCard title="Prochain match" background={COLORS.ink}>
          <HomeNote>Aucun match à venir pour l'instant.</HomeNote>
        </HomeCard>
      )}
      <ProfileCard username={username} played={played} streak={streak} />
      <BadgesCard badges={badges} />
      <LeaderboardPreview leaderboard={leaderboard} username={username} onShowAll={onShowLeaderboard} />
      <ActivityFeed matches={matches} now={now} />
      </div>
    </div>
  );
}

function AdminMatchRow({ match, onResult, onRemove, onEdit }) {
  const [h, setH] = useState("");
  const [a, setA] = useState("");
  const [editing, setEditing] = useState(false);
  const [editHome, setEditHome] = useState(match.home);
  const [editAway, setEditAway] = useState(match.away);
  const [editDate, setEditDate] = useState(toLocalInputValue(match.date));

  const startEdit = () => {
    setEditHome(match.home);
    setEditAway(match.away);
    setEditDate(toLocalInputValue(match.date));
    setEditing(true);
  };

  const saveEdit = () => {
    if (!editHome.trim() || !editAway.trim() || !editDate) return;
    onEdit(match.id, {
      home: editHome.trim(),
      away: editAway.trim(),
      date: new Date(editDate).toISOString(),
    });
    setEditing(false);
  };

  if (editing) {
    return (
      <div style={{ background: COLORS.ink2, border: `1px solid ${COLORS.amber}` }} className="rounded p-3 mb-2 space-y-2">
        <div className="flex gap-2">
          <input
            value={editHome}
            onChange={(e) => setEditHome(e.target.value)}
            style={{ background: COLORS.ink, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
            className="flex-1 rounded px-3 py-2 text-sm outline-none"
          />
          <input
            value={editAway}
            onChange={(e) => setEditAway(e.target.value)}
            style={{ background: COLORS.ink, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
            className="flex-1 rounded px-3 py-2 text-sm outline-none"
          />
        </div>
        <input
          type="datetime-local"
          value={editDate}
          onChange={(e) => setEditDate(e.target.value)}
          style={{ background: COLORS.ink, color: COLORS.paper, border: `1px solid ${COLORS.line}` }}
          className="w-full rounded px-3 py-2 text-sm outline-none"
        />
        <div className="flex gap-2">
          <button
            onClick={() => setEditing(false)}
            style={{ background: COLORS.ink, color: COLORS.paperDim, border: `1px solid ${COLORS.line}` }}
            className="flex-1 rounded py-1.5 text-xs font-semibold"
          >
            Annuler
          </button>
          <button
            onClick={saveEdit}
            style={{ background: COLORS.amber, color: COLORS.ink, boxShadow: AMBER_SHADOW }}
            className="active:scale-95 flex-1 rounded py-1.5 text-xs font-semibold flex items-center justify-center gap-1"
          >
            <Check size={13} /> Enregistrer
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ background: COLORS.ink2, border: `1px solid ${COLORS.line}`, boxShadow: CARD_SHADOW }} className="rounded p-3 mb-2">
      <div className="flex items-center justify-between mb-2">
        <div style={{ color: COLORS.paper }} className="text-sm">
          {match.home} <span style={{ color: COLORS.paperDim }}>vs</span> {match.away}
        </div>
        <div className="flex items-center gap-3">
          <button onClick={startEdit} style={{ color: COLORS.teal }} aria-label="Modifier le match">
            <Pencil size={14} />
          </button>
          <button onClick={() => onRemove(match.id)} style={{ color: COLORS.red }} aria-label="Supprimer le match">
            <X size={14} />
          </button>
        </div>
      </div>
      <div className="flex items-center justify-between mb-2">
        <div style={{ color: COLORS.paper }} className="text-xs">
          {fmtDate(match.date)}
        </div>
        <CategoryBadge category={match.category} />
      </div>
      <div className="flex items-center gap-2">
        <ScoreInput value={h} onChange={setH} />
        <span style={{ color: COLORS.paperDim }}>-</span>
        <ScoreInput value={a} onChange={setA} />
        <button
          onClick={() => h !== "" && a !== "" && onResult(match.id, h, a)}
          disabled={h === "" || a === ""}
          style={{
            background: h === "" || a === "" ? COLORS.line : COLORS.teal,
            color: COLORS.paper,
          }}
          className="ml-auto rounded px-3 py-1.5 text-xs font-semibold flex items-center gap-1"
        >
          <ChevronRight size={13} /> Clôturer
        </button>
      </div>
    </div>
  );
}

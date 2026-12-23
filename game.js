"use strict";

const $ = id => document.getElementById(id);
const screens = ["home-screen", "quiz-screen", "result-screen"];
const LETTERS = ["A", "B", "C", "D"];
const state = {set: null, questions: [], responses: [], questionIndex: 0, locked: false};

function showScreen(id) {
  screens.forEach(screen => { $(screen).hidden = screen !== id; });
  window.scrollTo(0, 0);
}
function shuffled(items) {
  const array = [...items];
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}
async function fetchJSON(path) {
  const response = await fetch(path, {cache: "no-store"});
  if (!response.ok) throw new Error(`${path} を読み込めませんでした（HTTP ${response.status}）。`);
  return response.json();
}
async function fetchText(path) {
  const response = await fetch(path, {cache: "no-store"});
  if (!response.ok) throw new Error(`${path} を読み込めませんでした（HTTP ${response.status}）。`);
  return response.text();
}
// RFC 4180-style CSV: quoted commas, line breaks and doubled quotation marks.
function parseCSV(source) {
  const text = source.replace(/^\uFEFF/, "");
  const rows = []; let row = []; let field = ""; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some(value => value.trim() !== "")) rows.push(row);
      row = []; field = "";
    } else field += c;
  }
  if (quoted) throw new Error("CSVの引用符が閉じられていません。");
  row.push(field);
  if (row.some(value => value.trim() !== "")) rows.push(row);
  if (!rows.length) throw new Error("CSVが空です。");
  const headers = rows.shift().map(h => h.trim());
  const required = ["id", "question", "choiceA", "choiceB", "choiceC", "choiceD", "answer"];
  for (const name of required) if (!headers.includes(name)) throw new Error(`CSVに「${name}」列がありません。`);
  return rows.map((values, index) => {
    const data = Object.fromEntries(headers.map((key, i) => [key, (values[i] || "").trim()]));
    if (values.length > headers.length) throw new Error(`${index + 2}行目：列数が多すぎます。カンマを含む文章は二重引用符で囲んでください。`);
    if (!data.id || !data.question || LETTERS.some(letter => !data[`choice${letter}`]) || !LETTERS.includes(data.answer.toUpperCase())) {
      throw new Error(`${index + 2}行目：問題文・4つの選択肢・正解（A～D）を確認してください。`);
    }
    data.answer = data.answer.toUpperCase();
    return data;
  });
}
function optionalImage(value, folder) {
  if (!value || value.toLowerCase() === "null") return null;
  // Files are local to their quiz folder. No external paths or URLs.
  if (value.includes("/") || value.includes("\\") || value === "." || value === "..") return null;
  return `${folder}/images/${encodeURIComponent(value)}`;
}
function loadError(message) { $("home-error").textContent = message; $("home-error").hidden = false; }

async function initialize() {
  showScreen("home-screen");
  $("set-list").textContent = "問題セットを読み込んでいます…";
  try {
    const index = await fetchJSON("quizzes/index.json");
    if (!Array.isArray(index.sets) || !index.sets.length) throw new Error("問題セットが登録されていません。");
    $("set-list").replaceChildren();
    for (const id of index.sets) {
      if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("問題セットのIDは半角英数字と _ - のみ使用できます。");
      const folder = `quizzes/${id}`;
      const config = await fetchJSON(`${folder}/config.json`);
      const card = document.createElement("button");
      card.className = "set-card"; card.type = "button";
      const title = document.createElement("span"); title.className = "set-card-title"; title.textContent = config.title || id;
      const description = document.createElement("span"); description.className = "set-card-description"; description.textContent = config.description || "4択クイズに挑戦";
      const count = document.createElement("span"); count.className = "set-card-count"; count.textContent = `出題数：最大${Number(config.questionCount) || 20}問`;
      card.append(title, description, count);
      card.addEventListener("click", () => startQuiz({id, folder, config, card}));
      $("set-list").append(card);
    }
    const requested = new URLSearchParams(location.search).get("set");
    if (requested) {
      const match = [...$("set-list").children].find((button, i) => index.sets[i] === requested);
      if (match) match.click();
    }
  } catch (error) { $("set-list").textContent = ""; loadError(`${error.message} ローカルで試すときはREADMEの方法でWebサーバーを起動してください。`); }
}
async function startQuiz(set) {
  $("home-error").hidden = true;
  set.card.disabled = true;
  try {
    const file = set.config.file || "questions.csv";
    if (!/^[a-zA-Z0-9_.-]+\.csv$/i.test(file) || file.startsWith(".")) throw new Error("CSVファイル名を確認してください。");
    const records = parseCSV(await fetchText(`${set.folder}/${file}`));
    if (!records.length) throw new Error("問題が1問もありません。");
    const ids = new Set();
    for (const record of records) {
      if (ids.has(record.id)) throw new Error(`問題ID「${record.id}」が重複しています。`);
      ids.add(record.id);
    }
    const questionCount = Number(set.config.questionCount);
    const limit = Number.isInteger(questionCount) && questionCount > 0 ? questionCount : 20;
    let chosen = set.config.shuffleQuestions === false ? [...records] : shuffled(records);
    chosen = chosen.slice(0, Math.min(limit, chosen.length));
    state.questions = chosen.map(q => {
      const choices = LETTERS.map(letter => ({letter, text: q[`choice${letter}`]}));
      return {
        ...q,
        imageUrl: optionalImage(q.image, set.folder),
        explanationImageUrl: optionalImage(q.explanationImage, set.folder),
        displayChoices: set.config.shuffleChoices ? shuffled(choices) : choices
      };
    });
    state.set = set; state.responses = []; state.questionIndex = 0; state.locked = false;
    renderQuestion(); showScreen("quiz-screen");
  } catch (error) { loadError(error.message); showScreen("home-screen"); }
  finally { set.card.disabled = false; }
}
function setImage(img, url) {
  img.hidden = !url;
  img.removeAttribute("src");
  if (url) img.src = url;
}
function renderQuestion() {
  const q = state.questions[state.questionIndex];
  $("question-number").textContent = `第${state.questionIndex + 1}問`;
  $("question-remaining").textContent = `残り${state.questions.length - state.questionIndex - 1}問`;
  $("question-title").textContent = q.question;
  setImage($("question-image"), q.imageUrl);
  $("choices").replaceChildren();
  q.displayChoices.forEach((choice, index) => {
    const button = document.createElement("button");
    button.type = "button"; button.className = "choice-button";
    button.textContent = `${LETTERS[index]}. ${choice.text}`;
    button.addEventListener("click", () => answer(choice.letter));
    $("choices").append(button);
  });
}
function answer(letter) {
  if (state.locked) return;
  state.locked = true;
  const q = state.questions[state.questionIndex];
  state.responses.push({question: q, choice: letter, correct: letter === q.answer});
  state.questionIndex++;
  if (state.questionIndex >= state.questions.length) {
    renderResult(); showScreen("result-screen");
  } else {
    renderQuestion(); window.scrollTo(0, 0);
  }
  state.locked = false;
}
function answerLabel(q, letter) { return `${letter}. ${q[`choice${letter}`]}`; }
function makeParagraph(parent, text, className = "") {
  const p = document.createElement("p"); p.textContent = text; if (className) p.className = className; parent.append(p); return p;
}
function addReviewImage(parent, url, alt, className) {
  if (!url) return;
  const img = document.createElement("img"); img.src = url; img.alt = alt; img.className = `answer-image ${className}`;
  img.addEventListener("error", () => img.remove()); parent.append(img);
}
function renderResult() {
  const correct = state.responses.filter(r => r.correct).length;
  const total = state.responses.length;
  $("result-set-title").textContent = state.set.config.title || state.set.id;
  $("result-score").textContent = `${correct} / ${total} 問正解`;
  $("result-percent").textContent = `正答率 ${Math.round(correct / total * 100)}%`;
  $("copy-status").textContent = "";
  $("review-list").replaceChildren();
  state.responses.forEach((r, i) => {
    const details = document.createElement("details"); details.className = "review-item";
    const summary = document.createElement("summary");
    const badge = document.createElement("span"); badge.className = `review-status ${r.correct ? "ok" : "ng"}`;
    badge.textContent = r.correct ? "正解" : "不正解";
    const questionText = document.createElement("span"); questionText.className = "review-question";
    questionText.textContent = `第${i + 1}問　${r.question.question}`;
    summary.append(badge, questionText); details.append(summary);
    const body = document.createElement("div"); body.className = "review-details";
    if (r.question.imageUrl) {
      makeParagraph(body, "出題画像", "review-label");
      addReviewImage(body, r.question.imageUrl, "出題時の画像", "original-image");
    }
    makeParagraph(body, `あなたの回答：${answerLabel(r.question, r.choice)}`);
    makeParagraph(body, `正解：${answerLabel(r.question, r.question.answer)}`, "answer-correct");
    if (r.question.explanation && r.question.explanation.toLowerCase() !== "null") {
      makeParagraph(body, "解説", "review-label");
      makeParagraph(body, r.question.explanation, "explanation");
    }
    if (r.question.explanationImageUrl) {
      makeParagraph(body, "解説画像", "review-label");
      addReviewImage(body, r.question.explanationImageUrl, "解説の参考画像", "");
    }
    if (!r.question.explanation && !r.question.explanationImageUrl) makeParagraph(body, "この問題の解説はありません。");
    details.append(body); $("review-list").append(details);
  });
}
async function copyResult() {
  const total = state.responses.length;
  const correct = state.responses.filter(r => r.correct).length;
  const line = state.responses.map((r, i) => `${i + 1}:${r.correct ? "○" : "×"}`).join("  ");
  const value = `${state.set.config.title || "四択クイズ"}\n${correct} / ${total}問正解（正答率${Math.round(correct / total * 100)}%）\n${line}`;
  try {
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(value);
    else {
      const textarea = document.createElement("textarea"); textarea.value = value;
      textarea.style.position = "fixed"; textarea.style.opacity = "0";
      document.body.append(textarea); textarea.select();
      if (!document.execCommand("copy")) throw new Error("コピーできませんでした。");
      textarea.remove();
    }
    $("copy-status").textContent = "コピーしました。Discordなどに貼り付けられます。";
  } catch (_) { $("copy-status").textContent = "コピーできませんでした。ブラウザの設定をご確認ください。"; }
}
$("question-image").addEventListener("error", () => { $("question-image").hidden = true; });
$("copy-result").addEventListener("click", copyResult);
$("retry").addEventListener("click", () => startQuiz(state.set));
$("back-home").addEventListener("click", () => showScreen("home-screen"));
initialize();

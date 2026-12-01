// Variables used by Scriptable.
// icon-color: green; icon-glyph: calendar-check;

const settings = { url: "htapi.url", token: "htapi.token" };
let habitId = args.queryParameters.habit || args.widgetParameter;
let widgetFamily = config.widgetFamily || args.queryParameters.size || "medium";

async function setup() {
  const alert = new Alert();
  alert.title = "Habit Tracker setup";
  alert.message = "Use your HTTPS API address and the token from your server. These are saved in the iPhone Keychain.";
  alert.addTextField("https://habits.steenblik.ch", Keychain.contains(settings.url) ? Keychain.get(settings.url) : "https://habits.steenblik.ch");
  alert.addSecureTextField("API token", Keychain.contains(settings.token) ? Keychain.get(settings.token) : "");
  alert.addAction("Save");
  alert.addCancelAction("Cancel");
  if (await alert.presentAlert() === -1) return false;
  const url = alert.textFieldValue(0).trim().replace(/\/+$/, "");
  const token = alert.textFieldValue(1).trim();
  if (!url.startsWith("https://") || token.length < 32) {
    throw new Error("Enter an HTTPS address and an API token of at least 32 characters.");
  }
  Keychain.set(settings.url, url);
  Keychain.set(settings.token, token);
  return true;
}

async function request(path, body) {
  const req = new Request(Keychain.get(settings.url) + path);
  req.timeoutInterval = 15;
  req.headers = { Authorization: "Bearer " + Keychain.get(settings.token) };
  if (body !== undefined) {
    req.method = "PUT";
    req.headers["Content-Type"] = "application/json";
    req.body = JSON.stringify(body);
  }
  const response = await req.loadString();
  if (req.response.statusCode < 200 || req.response.statusCode >= 300) {
    throw new Error("API returned " + req.response.statusCode + ". Check your address and token.");
  }
  return response ? JSON.parse(response) : null;
}

const files = FileManager.local();
const cachePath = () => files.joinPath(files.cacheDirectory(), "htapi-" + habitId + ".json");

async function history(allowCache) {
  try {
    const data = await request("/api/habits/" + habitId + "/history");
    files.writeString(cachePath(), JSON.stringify(data));
    return { data, stale: false };
  } catch (error) {
    if (!allowCache || !files.fileExists(cachePath())) throw error;
    return { data: JSON.parse(files.readString(cachePath())), stale: true };
  }
}

function currentValue(data) {
  return data.days[data.days.length - 1].value || 0;
}

async function save(date, value) {
  await request("/api/habits/" + habitId + "/days/" + date, { value });
}

async function edit(data) {
  const alert = new Alert();
  alert.title = data.habit.name + " · " + data.today;
  const value = data.days[data.days.length - 1].value;
  if (data.habit.type === "boolean") {
    alert.message = value == null ? "No entry recorded for today." : "Today's value is " + (value ? "Yes." : "No.");
    alert.addAction("Yes");
    alert.addAction("No");
    alert.addCancelAction("Cancel");
    const choice = await alert.presentAlert();
    if (choice !== -1) await save(data.today, choice === 0 ? 1 : 0);
  } else {
    alert.message = "Today's total" + (data.habit.unit ? " (" + data.habit.unit + ")" : "");
    const field = alert.addTextField(data.habit.unit || "Value", String(currentValue(data)));
    field.setNumberPadKeyboard();
    alert.addAction("Save");
    alert.addCancelAction("Cancel");
    if (await alert.presentAlert() === -1) return;
    const text = alert.textFieldValue(0).trim();
    const value = Number(text);
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value > 2147483647) {
      throw new Error("Enter a whole number, zero or greater.");
    }
    await save(data.today, value);
  }
}

function heatmap(data, accessory, small) {
  const ctx = new DrawContext();
  const cell = 12, gap = 3, columns = small ? 13 : 54;
  const days = small ? data.days.slice(-84) : data.days;
  ctx.size = new Size(columns * (cell + gap), 7 * (cell + gap));
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const start = new Date(days[0].date + "T12:00:00Z");
  const firstRow = (start.getUTCDay() + 6) % 7;
  const rgb = data.habit.color.match(/[a-f\d]{2}/gi).map(value => parseInt(value, 16));
  days.forEach((day, index) => {
    const position = firstRow + index;
    const progress = Math.min((day.value || 0) / data.habit.target, 1);
    const strength = day.value == null ? 0 : (data.habit.inverted ? 1 - progress : progress);
    let color;
    if (accessory) {
      color = new Color("#ffffff", strength > 0 ? 0.25 + 0.75 * strength : 0.12);
    } else {
      const components = rgb.map(channel => Math.round(28 + (channel - 28) * strength));
      color = new Color("#" + components.map(value => value.toString(16).padStart(2, "0")).join(""));
    }
    ctx.setFillColor(color);
    const rect = new Rect(Math.floor(position / 7) * (cell + gap), (position % 7) * (cell + gap), cell, cell);
    const path = new Path();
    path.addRoundedRect(rect, 2, 2);
    ctx.addPath(path);
    ctx.fillPath();
  });
  return ctx.getImage();
}

function render(data, stale) {
  const widget = new ListWidget();
  const accessory = widgetFamily.startsWith("accessory");
  const small = widgetFamily === "small";
  const recorded = data.days[data.days.length - 1].value != null;
  const value = !recorded ? "Not recorded" : (data.habit.type === "boolean" ? (currentValue(data) ? "Yes" : "No") : currentValue(data) + (data.habit.unit ? " " + data.habit.unit : ""));
  widget.backgroundColor = Color.black();
  widget.setPadding(accessory ? 0 : 12, accessory ? 0 : 14, accessory ? 0 : 12, accessory ? 0 : 14);
  widget.url = URLScheme.forRunningScript() + "&habit=" + habitId + "&action=edit&size=" + widgetFamily;
  widget.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);

  const title = widget.addText(small ? data.habit.name : data.habit.name + " · " + value);
  title.font = Font.semiboldSystemFont(accessory ? 11 : (small ? 13 : 14));
  title.textColor = Color.white();
  title.lineLimit = 1;
  if (small) {
    widget.addSpacer(3);
    const total = widget.addText(value);
    total.font = Font.semiboldSystemFont(recorded ? 20 : 13);
    total.textColor = recorded ? new Color(data.habit.color) : Color.gray();
    total.lineLimit = 1;
    total.minimumScaleFactor = 0.6;
  }
  widget.addSpacer(accessory ? 2 : (small ? 6 : 8));
  const image = widget.addImage(heatmap(data, accessory, small));
  image.resizable = true;
  image.applyFittingContentMode();
  widget.addSpacer(accessory ? 2 : (small ? 6 : 8));

  if (!accessory && data.habit.type === "boolean" && typeof widget.addToggle === "function" && !stale) {
    widget.addToggle(small ? "Yes" : "Yes today", currentValue(data) > 0, { id: habitId + ":" + data.today });
  } else {
    const caption = widget.addText(stale ? "Offline · saved data" : (data.habit.type === "boolean" ? "Tap to update" : (small ? "Tap to enter total" : "Tap to enter today's total")));
    caption.font = Font.systemFont(accessory ? 9 : 10);
    caption.textColor = Color.gray();
  }
  return widget;
}

async function main() {
  const configured = Keychain.contains(settings.url) && Keychain.contains(settings.token);
  const editing = !config.runsInWidget && (args.queryParameters.action === "edit" || Boolean(args.widgetParameter));
  if (!configured || (!config.runsInWidget && !editing)) {
    if (config.runsInWidget) throw new Error("Run Habit Tracker in Scriptable once to set it up.");
    if (!await setup()) return;
  }
  const action = args.widgetAction;
  if (!habitId && !config.runsInWidget) {
    const habits = await request("/api/habits");
    if (!habits.length) throw new Error("Create a habit on the management page first.");
    const picker = new Alert();
    picker.title = "Preview a habit";
    habits.forEach(habit => picker.addAction(habit.name));
    picker.addCancelAction("Cancel");
    const choice = await picker.presentSheet();
    if (choice === -1) return;
    habitId = habits[choice].id;
  }
  if (!habitId || !/^[a-z][a-z0-9-]{0,63}$/.test(habitId)) {
    throw new Error("Set the widget parameter to a habit ID from your API.");
  }
  if (!config.runsInWidget && !editing) {
    const sizes = new Alert();
    sizes.title = "Preview size";
    sizes.addAction("Small · last 84 days");
    sizes.addAction("Medium · last 372 days");
    sizes.addCancelAction("Cancel");
    const choice = await sizes.presentSheet();
    if (choice === -1) return;
    widgetFamily = choice === 0 ? "small" : "medium";
  }
  if (action && action.id) {
    const { data } = await history(false);
    if (data.habit.type === "boolean" && action.id === habitId + ":" + data.today) {
      await save(data.today, action.isOn ? 1 : 0);
    }
  } else if (editing) {
    const { data } = await history(false);
    await edit(data);
  }
  const { data, stale } = await history(true);
  const widget = render(data, stale);
  Script.setWidget(widget);
  if (!config.runsInWidget) {
    if (widgetFamily === "small") await widget.presentSmall();
    else await widget.presentMedium();
  }
}

try {
  await main();
} catch (error) {
  if (config.runsInWidget) {
    const widget = new ListWidget();
    widget.backgroundColor = Color.black();
    const text = widget.addText("Habit Tracker\n" + error.message);
    text.textColor = Color.white();
    text.font = Font.systemFont(12);
    widget.url = URLScheme.forRunningScript();
    Script.setWidget(widget);
  } else {
    const alert = new Alert();
    alert.title = "Habit Tracker";
    alert.message = error.message;
    alert.addAction("OK");
    await alert.presentAlert();
  }
}
Script.complete();

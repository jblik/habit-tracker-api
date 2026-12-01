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
  const headers = { Authorization: "Bearer " + Keychain.get(settings.token) };
  if (body !== undefined) {
    req.method = "PUT";
    headers["Content-Type"] = "application/json";
    req.body = JSON.stringify(body);
  }
  req.headers = headers;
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

function quickValues(data) {
  return [0, 1, 2, 3, 4].map(step => Math.round(data.habit.target * step / 4));
}

function nextQuickValue(data) {
  return quickValues(data).find(value => value > currentValue(data)) || 0;
}

async function save(date, value) {
  await request("/api/habits/" + habitId + "/days/" + date, { value });
}

async function edit(data) {
  const alert = new Alert();
  alert.title = data.habit.name + " · " + data.today;
  const value = data.days[data.days.length - 1].value;
  if (data.habit.type === "boolean") {
    await save(data.today, value > 0 ? 0 : 1);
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
  const cell = 24, gap = 5;
  const columns = accessory ? (widgetFamily === "accessoryCircular" ? 7 : 22) : (small ? 8 : 18);
  const today = new Date(data.today + "T12:00:00Z");
  const todayRow = (today.getUTCDay() + 6) % 7;
  let first = Math.max(0, data.days.length - ((columns - 1) * 7 + todayRow + 1));
  const start = new Date(data.days[first].date + "T12:00:00Z");
  const firstRow = (start.getUTCDay() + 6) % 7;
  first += (7 - firstRow) % 7;
  const days = data.days.slice(first);
  ctx.size = new Size(Math.ceil(days.length / 7) * (cell + gap) - gap, 7 * (cell + gap) - gap);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const rgb = data.habit.color.match(/[a-f\d]{2}/gi).map(value => parseInt(value, 16));
  days.forEach((day, index) => {
    const position = index;
    const progress = Math.min((day.value || 0) / data.habit.target, 1);
    const strength = day.value == null ? 0 : (data.habit.inverted ? 1 - progress : progress);
    let color;
    if (accessory) {
      const gray = Math.round(40 + 215 * strength).toString(16).padStart(2, "0");
      color = new Color("#" + gray.repeat(3));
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

function lockScreenHeatmap(data, circular, size) {
  const ctx = new DrawContext();
  const width = size.width * 72 / size.height;
  ctx.size = new Size(width, 72);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  ctx.setTextColor(Color.white());
  ctx.setFont(Font.semiboldSystemFont(circular ? 9 : 10));
  ctx.setTextAlignedCenter();
  ctx.drawTextInRect(data.habit.name, new Rect(circular ? 12 : 6, circular ? 10 : 5, circular ? 48 : width - 12, 12));
  const map = heatmap(data, true, false);
  // The circular mask must contain both the title and every corner of the grid.
  const scale = Math.min((circular ? 42 : width - 12) / map.size.width, (circular ? 42 : 46) / map.size.height);
  const gridWidth = map.size.width * scale;
  const gridHeight = map.size.height * scale;
  ctx.drawImageInRect(map, new Rect((width - gridWidth) / 2, circular ? 23 : 20, gridWidth, gridHeight));
  return ctx.getImage();
}

function render(data, stale) {
  const widget = new ListWidget();
  const accessory = widgetFamily.startsWith("accessory");
  const small = widgetFamily === "small";
  const circular = widgetFamily === "accessoryCircular";
  const recorded = data.days[data.days.length - 1].value != null;
  const value = !recorded ? "Not recorded" : (data.habit.type === "boolean" ? (currentValue(data) ? "Yes" : "No") : currentValue(data) + (data.habit.unit ? " " + data.habit.unit : ""));
  widget.backgroundColor = Color.black();
  widget.setPadding(0, 0, 0, 0);
  const content = widget.addStack();
  content.layoutVertically();
  content.centerAlignContent();
  const padding = accessory ? 0 : 10;
  content.setPadding(padding, padding, padding, padding);
  const inline = (accessory || data.habit.type === "boolean") && typeof content.setAction === "function";
  const launch = URLScheme.forRunningScript();
  if (inline) {
    const next = data.habit.type === "boolean" ? (currentValue(data) > 0 ? 0 : 1) : nextQuickValue(data);
    const label = data.habit.type === "boolean" ? "Toggle today's " + data.habit.name : "Set today's " + data.habit.name + " to " + next + (data.habit.unit ? " " + data.habit.unit : "");
    content.setAction(label, { id: habitId + ":" + data.today + ":" + next });
  } else {
    widget.url = launch + (launch.includes("?") ? "&" : "?") + "habit=" + encodeURIComponent(habitId) + "&action=edit&size=" + encodeURIComponent(widgetFamily);
  }
  widget.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);

  if (accessory) {
    const screen = Device.screenSize();
    const width = Math.min(screen.width, screen.height);
    const height = width >= 414 ? 76 : (width >= 375 ? 72 : 68);
    const rectangularWidth = width >= 428 ? 172 : (width >= 390 ? 160 : (width >= 375 ? 157 : 153));
    const size = new Size(circular ? height : rectangularWidth, circular || width !== 414 ? height : 72);
    content.size = size;
    const image = content.addImage(lockScreenHeatmap(data, circular, size));
    image.imageSize = size;
    image.resizable = true;
    image.applyFittingContentMode();
    return widget;
  }

  {
    const header = content.addStack();
    header.addSpacer();
    const title = header.addText(accessory ? data.habit.name : data.habit.name + " · " + value + (stale ? " · Offline" : ""));
    title.font = Font.semiboldSystemFont(accessory ? 9 : 11);
    title.textColor = Color.white();
    title.lineLimit = 1;
    title.minimumScaleFactor = 0.7;
    title.centerAlignText();
    header.addSpacer();
    if (!accessory && data.habit.type === "count" && typeof header.setAction === "function") {
      const next = nextQuickValue(data);
      header.setAction("Set today's " + data.habit.name + " to " + next + (data.habit.unit ? " " + data.habit.unit : ""), { id: habitId + ":" + data.today + ":" + next });
    }
    content.addSpacer(accessory ? 2 : 5);
  }
  content.addSpacer();
  const grid = content.addStack();
  grid.addSpacer();
  const image = grid.addImage(heatmap(data, accessory, small));
  image.resizable = true;
  image.applyFittingContentMode();
  grid.addSpacer();
  content.addSpacer();

  return widget;
}

async function main() {
  const configured = Keychain.contains(settings.url) && Keychain.contains(settings.token);
  const editing = !config.runsInWidget && (args.queryParameters.action === "edit" || Boolean(args.widgetParameter));
  if (!configured || (!config.runsInWidget && !editing)) {
    if (config.runsInWidget) throw new Error("Run Habit Tracker in Scriptable once to set it up.");
    if (!await setup()) return;
  }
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
    sizes.addAction("Small · 8 weeks");
    sizes.addAction("Medium · 18 weeks");
    sizes.addAction("Lock Screen circular · 7 weeks");
    sizes.addAction("Lock Screen rectangular · 22 weeks");
    sizes.addCancelAction("Cancel");
    const choice = await sizes.presentSheet();
    if (choice === -1) return;
    widgetFamily = ["small", "medium", "accessoryCircular", "accessoryRectangular"][choice];
  }
  const action = args.widgetAction;
  if (action && action.id) {
    const { data } = await history(false);
    const prefix = habitId + ":" + data.today + ":";
    if (data.habit.type === "boolean" && (action.id === prefix + "0" || action.id === prefix + "1")) {
      await save(data.today, action.id === prefix + "1" ? 1 : 0);
    } else if (data.habit.type === "count") {
      const value = quickValues(data).find(value => action.id === prefix + value);
      if (value !== undefined) await save(data.today, value);
    }
  } else if (editing) {
    const { data } = await history(false);
    await edit(data);
  }
  const { data, stale } = await history(true);
  const widget = render(data, stale);
  Script.setWidget(widget);
  if (!config.runsInWidget && !editing) {
    if (widgetFamily === "accessoryCircular") await widget.presentAccessoryCircular();
    else if (widgetFamily === "accessoryRectangular") await widget.presentAccessoryRectangular();
    else if (widgetFamily === "small") await widget.presentSmall();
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

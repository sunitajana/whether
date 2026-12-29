const API = {
  geocoding: "https://geocoding-api.open-meteo.com/v1/search",
  forecast: "https://api.open-meteo.com/v1/forecast",
};
const STORAGE_KEY = "somnath-weather-city";

// Weather codes from the Open-Meteo documentation
const WEATHER_TYPES = [
  { codes: [0, 1], label: "Clear", icon: "clear" },
  { codes: [2, 3], label: "Cloudy", icon: "cloudy" },
  { codes: [45, 48], label: "Fog", icon: "fog" },
  { codes: [51, 53, 55, 56, 57], label: "Drizzle", icon: "rain" },
  { codes: [61, 63, 65, 66, 67, 80, 81, 82], label: "Rain", icon: "rain" },
  { codes: [71, 73, 75, 77, 85, 86], label: "Snow", icon: "snow" },
  { codes: [95, 96, 99], label: "Thunderstorm", icon: "storm" },
];

const form = document.getElementById("weather-form");
const input = document.getElementById("city-input");
const button = document.getElementById("search-button");
const statusText = document.getElementById("status");
const currentCard = document.getElementById("current");
const forecastSection = document.getElementById("forecast-section");
const forecastList = document.getElementById("forecast");
const suggestionList = document.getElementById("suggestions");

let suggestions = [];
let activeIndex = -1;
let typingTimer;
let latestQuery = "";

function showStatus(message, isError = false) {
  statusText.textContent = message;
  statusText.classList.toggle("somnath-weather-error", isError);
}

function getInputError(name) {
  if (name === "") return "Please type a city name.";
  if (name.length < 2) return "Type at least 2 letters.";
  if (!/^[\p{L}\p{M}\p{N} .,()'’-]+$/u.test(name) || !/\p{L}/u.test(name)) {
    return "Please type a place name, without symbols.";
  }
  return "";
}

async function getJson(url) {
  let response;

  try {
    response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  } catch (error) {
    throw new Error(
      "Network problem. Check your internet connection and try again.",
    );
  }

  if (!response.ok) {
    throw new Error(
      "The weather service is not responding. Please try again later.",
    );
  }

  return response.json();
}

// "Salt Lake, West Bengal" searches "Salt Lake" and keeps results from West Bengal
async function findPlaces(text) {
  const [name, ...rest] = text.split(",").map((part) => part.trim());
  const area = rest.join(" ").toLowerCase();
  const params = new URLSearchParams({
    name: name,
    count: area ? 50 : 8,
    language: "en",
  });
  const data = await getJson(`${API.geocoding}?${params}`);
  const places = data.results || [];

  if (!area) return places;

  return places
    .filter((place) => getRegion(place).toLowerCase().includes(area))
    .slice(0, 8);
}

// District, state and country, so places with the same name can be told apart
function getRegion(place) {
  const parts = [place.admin2, place.admin1, place.country].filter(Boolean);
  return [...new Set(parts)].join(", ");
}

function getWeather(latitude, longitude) {
  const params = new URLSearchParams({
    latitude: latitude,
    longitude: longitude,
    current:
      "temperature_2m,weather_code,apparent_temperature,relative_humidity_2m,wind_speed_10m",
    daily: "weather_code,temperature_2m_max,temperature_2m_min",
    forecast_days: 5,
    timezone: "auto",
  });

  return getJson(`${API.forecast}?${params}`);
}

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function getWeatherType(code) {
  return (
    WEATHER_TYPES.find((type) => type.codes.includes(code)) || {
      label: "Unknown",
      icon: "cloudy",
    }
  );
}

function createIcon(name) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  const use = document.createElementNS(namespace, "use");

  svg.setAttribute("class", "somnath-weather-icon");
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", `#icon-${name}`);
  svg.append(use);

  return svg;
}

function createStat(name, value) {
  const stat = createElement("div", "somnath-weather-stat", "");
  stat.append(
    createElement("dt", "somnath-weather-stat-name", name),
    createElement("dd", "somnath-weather-stat-value", value),
  );
  return stat;
}

function showCurrent(city, current) {
  const type = getWeatherType(current.weather_code);
  const place = city.name;
  const today = new Date(current.time).toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const details = createElement("div", "somnath-weather-details", "");
  details.append(
    createElement("h2", "somnath-weather-city", place),
    createElement("p", "somnath-weather-region", getRegion(city)),
    createElement("p", "somnath-weather-today", today),
    createElement(
      "p",
      "somnath-weather-temp",
      `${Math.round(current.temperature_2m)}°C`,
    ),
    createElement("p", "somnath-weather-label", type.label),
  );

  const stats = createElement("dl", "somnath-weather-stats", "");
  stats.append(
    createStat("Feels like", `${Math.round(current.apparent_temperature)}°C`),
    createStat("Humidity", `${current.relative_humidity_2m}%`),
    createStat("Wind", `${Math.round(current.wind_speed_10m)} km/h`),
  );

  currentCard.replaceChildren(details, createIcon(type.icon), stats);
}

function showForecast(daily) {
  const cards = daily.time.map((date, index) => {
    const type = getWeatherType(daily.weather_code[index]);
    const day = new Date(`${date}T00:00`).toLocaleDateString("en-IN", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
    const max = Math.round(daily.temperature_2m_max[index]);
    const min = Math.round(daily.temperature_2m_min[index]);

    const card = createElement("li", "somnath-weather-day", "");
    card.append(
      createElement("p", "somnath-weather-date", day),
      createIcon(type.icon),
      createElement("p", "somnath-weather-label", type.label),
      createElement("p", "somnath-weather-range", `${max}° / ${min}°`),
    );
    return card;
  });

  forecastList.replaceChildren(...cards);
}

// Loads the weather for a chosen place, or looks up the typed name first
async function loadWeather(selected, typedName) {
  hideSuggestions();
  button.disabled = true;
  currentCard.hidden = true;
  forecastSection.hidden = true;
  showStatus("Loading...");

  try {
    const city = selected || (await findPlaces(typedName))[0];

    if (!city) {
      throw new Error("City not found. Check the spelling and try again.");
    }

    const weather = await getWeather(city.latitude, city.longitude);

    showCurrent(city, weather.current);
    showForecast(weather.daily);
    currentCard.hidden = false;
    forecastSection.hidden = false;
    showStatus("");
    input.value = city.name;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(city));
  } catch (error) {
    showStatus(error.message, true);
  } finally {
    button.disabled = false;
  }
}

function hideSuggestions() {
  clearTimeout(typingTimer);
  latestQuery = "";
  suggestions = [];
  activeIndex = -1;
  suggestionList.hidden = true;
  suggestionList.replaceChildren();
  input.setAttribute("aria-expanded", "false");
  input.removeAttribute("aria-activedescendant");
}

function showSuggestions(places) {
  suggestions = places;
  activeIndex = -1;
  input.removeAttribute("aria-activedescendant");

  const items = places.map((place, index) => {
    const item = createElement("li", "somnath-weather-suggestion", "");
    item.id = `suggestion-${index}`;
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", "false");
    item.append(
      createElement("span", "somnath-weather-suggestion-name", place.name),
      createElement(
        "span",
        "somnath-weather-suggestion-region",
        getRegion(place),
      ),
    );
    item.addEventListener("click", () => loadWeather(place));
    return item;
  });

  suggestionList.replaceChildren(...items);
  suggestionList.hidden = false;
  input.setAttribute("aria-expanded", "true");
}

function showLoading() {
  const item = createElement(
    "li",
    "somnath-weather-loading",
    "Searching places...",
  );
  item.setAttribute("role", "presentation");
  suggestionList.replaceChildren(item);
  suggestionList.hidden = false;
}

async function updateSuggestions(text) {
  latestQuery = text;

  try {
    const places = await findPlaces(text);
    if (text !== latestQuery) return; // the user has typed something else

    if (places.length === 0) {
      hideSuggestions();
      showStatus("No matching place found. Check the spelling.", true);
      return;
    }

    showSuggestions(places);
  } catch (error) {
    if (text !== latestQuery) return;
    hideSuggestions();
    showStatus(error.message, true);
  }
}

function highlight(index) {
  activeIndex = (index + suggestions.length) % suggestions.length;

  [...suggestionList.children].forEach((item, i) => {
    item.setAttribute("aria-selected", String(i === activeIndex));
  });

  input.setAttribute("aria-activedescendant", `suggestion-${activeIndex}`);
  suggestionList.children[activeIndex].scrollIntoView({ block: "nearest" });
}

form.addEventListener("submit", (event) => {
  event.preventDefault();

  const name = input.value.trim();
  const inputError = getInputError(name);

  if (inputError) {
    hideSuggestions();
    showStatus(inputError, true);
    return;
  }

  loadWeather(suggestions[activeIndex], name);
});

// Debounce: ask for suggestions only after the user pauses typing
input.addEventListener("input", () => {
  hideSuggestions();
  showStatus("");

  const text = input.value.trim();
  if (text.length < 2) return;

  showLoading();

  typingTimer = setTimeout(() => {
    const inputError = getInputError(text);

    if (inputError) {
      hideSuggestions();
      showStatus(inputError, true);
    } else {
      updateSuggestions(text);
    }
  }, 400);
});

input.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    hideSuggestions();
  }

  if (suggestions.length === 0) return;

  if (event.key === "ArrowDown") {
    event.preventDefault();
    highlight(activeIndex + 1);
  }

  if (event.key === "ArrowUp") {
    event.preventDefault();
    highlight(activeIndex <= 0 ? suggestions.length - 1 : activeIndex - 1);
  }
});

document.addEventListener("click", (event) => {
  if (!event.target.closest(".somnath-weather-search")) hideSuggestions();
});

function getLastPlace() {
  try {
    const place = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return place && typeof place.latitude === "number" ? place : null;
  } catch (error) {
    return null;
  }
}

const lastPlace = getLastPlace();

if (lastPlace) {
  input.value = lastPlace.name;
  loadWeather(lastPlace);
} else {
  showStatus("Search for a city to see its weather.");
}
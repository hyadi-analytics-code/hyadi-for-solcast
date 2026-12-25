# Read-only Solcast client: historic and recent irradiance and weather. Needs httr2 and weather.R in the same folder.
# Set SOLCAST_API_KEY in a project .Renviron that git ignores. Then:
#   source("weather.R"); source("solcast.R")
#   data <- get_timeseries(37.4, -6, "2025-01-01", "2026-01-01")

SOLCAST_VARIABLES <- c(ghi = "ghi_w_m2", dni = "dni_w_m2", dhi = "dhi_w_m2", air_temp = "air_temp_c", wind_speed_10m = "wind_speed_m_s", albedo = "albedo", relative_humidity = "relative_humidity_percent",
  dewpoint_temp = "dew_point_c", precipitation_rate = "precipitation_mm", clearsky_ghi = "clearsky_ghi_w_m2", cloud_opacity = "cloud_opacity_percent", surface_pressure = "pressure_hpa")

.solcast_get <- function(path, query) {
  key <- Sys.getenv("SOLCAST_API_KEY"); if (!nzchar(key)) stop("Set SOLCAST_API_KEY first.")
  base <- Sys.getenv("SOLCAST_API_BASE_URL", "https://api.solcast.com.au")
  if (!grepl("^https://|^http://(127\\.0\\.0\\.1|localhost)(:|/|$)", base)) stop("The Solcast address must use https.")
  req <- httr2::request(paste0(base, "/data/", path, "/radiation_and_weather")) |> httr2::req_url_query(!!!query, format = "json;version=3") |>
    httr2::req_auth_bearer_token(key) |> httr2::req_options(followlocation = FALSE) |> httr2::req_timeout(180) |>
    httr2::req_retry(max_tries = 5, is_transient = \(r) httr2::resp_status(r) %in% c(429, 500, 502, 503, 504)) |>
    httr2::req_error(is_error = \(r) httr2::resp_status(r) != 200, body = \(r) tryCatch(httr2::resp_body_json(r)$response_status$message, error = \(e) NULL))
  got <- httr2::resp_body_json(httr2::req_perform(req), simplifyVector = TRUE)$estimated_actuals
  if (is.null(got)) stop("Solcast answered in a form this script does not know.")
  got
}

# One row per period, stamped with its start and end in UTC. start is included and end is not. Dates are in the site's own time.
# Each 31 days is one request on your Solcast plan. Save the result, so that you do not pay for it twice.
get_timeseries <- function(latitude, longitude, start, end, resolution = c("hourly", "5minute", "10minute", "15minute", "30minute", "daily", "monthly", "yearly"), time_zone = NULL, site_name = NULL,
                           variables = c("ghi", "dni", "dhi", "air_temp", "wind_speed_10m", "albedo")) {
  resolution <- match.arg(resolution); time_zone <- .zone(time_zone, longitude)
  minutes <- switch(resolution, "5minute" = 5, "10minute" = 10, "15minute" = 15, "30minute" = 30, 60); step <- minutes * 60
  unknown <- setdiff(variables, names(SOLCAST_VARIABLES)); if (length(unknown)) stop("Unknown variables: ", paste(unknown, collapse = ", "))
  now <- floor(as.numeric(Sys.time()) / step) * step; edge <- now - 7 * 86400
  from <- floor(as.numeric(.instant(start, time_zone)) / step) * step; to <- min(as.numeric(.instant(end, time_zone)), now)
  if (from >= to) stop("end must be after start, and the period cannot be in the future.")
  if (from < as.numeric(as.POSIXct("2007-01-01", tz = "UTC"))) stop("Solcast data starts on 1 January 2007.")
  place <- list(latitude = round(latitude, 6), longitude = round(longitude, 6), period = paste0("PT", minutes, "M"), output_parameters = paste(variables, collapse = ","))
  iso <- \(t) format(as.POSIXct(t, origin = "1970-01-01", tz = "UTC"), "%Y-%m-%dT%H:%M:%SZ")
  parts <- list()
  if (from < edge) for (a in seq(from, min(to, edge) - 1, by = 31 * 86400)) parts[[length(parts) + 1]] <- .solcast_get("historic", c(place, start = iso(a), end = iso(min(a + 31 * 86400, to, edge))))
  if (to > edge) parts[[length(parts) + 1]] <- .solcast_get("live", c(place, hours = 168))
  parts <- Filter(\(p) length(p) && nrow(p), parts); if (!length(parts)) stop("Solcast has no data for this period.")
  raw <- do.call(rbind, lapply(parts, \(p) { for (v in setdiff(variables, names(p))) p[[v]] <- NA_real_; p[c("period_end", variables)] }))
  stop_at <- as.POSIXct(substr(raw$period_end, 1, 19), format = "%Y-%m-%dT%H:%M:%S", tz = "UTC")
  data <- data.frame(site_id = paste(place$latitude, place$longitude, sep = ","), site_name = if (is.null(site_name)) paste(place$latitude, place$longitude, sep = ",") else site_name, period_start = stop_at - step, period_end = stop_at)
  for (v in variables) data[[SOLCAST_VARIABLES[[v]]]] <- as.numeric(raw[[v]])
  if ("precipitation_mm" %in% names(data)) data$precipitation_mm <- data$precipitation_mm * minutes / 60  # Solcast gives mm/h
  data <- data[order(data$period_start), ]; data <- data[!duplicated(data$period_start) & as.numeric(data$period_start) >= from & as.numeric(data$period_start) < to, ]
  rownames(data) <- NULL
  if (resolution %in% c("daily", "monthly", "yearly")) aggregate_periods(data, resolution, time_zone) else data
}

# Irradiation in kWh/m2 and mean weather by month. Pass tracker = list(gcr = 0.4, max_angle = 60) to add poa_kwh_m2.
get_monthly_summary <- function(latitude, longitude, start, end, time_zone = NULL, tracker = NULL, ...) {
  data <- get_timeseries(latitude, longitude, start, end, if (is.null(tracker)) "hourly" else "15minute", time_zone, ...)
  if (!is.null(tracker)) data <- do.call(transpose_tracker, c(list(data, latitude, longitude), tracker))
  aggregate_periods(data, "monthly", .zone(time_zone, longitude))
}

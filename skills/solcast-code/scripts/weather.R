# Shared by the Hyadi weather plugins: sun position, single-axis tracker transposition and monthly summaries.
# Base R only. It works on any data frame with period_start (POSIXct, UTC), ghi_w_m2 and, if you have them, dni_w_m2 and dhi_w_m2.

.rad <- pi / 180

# Apparent sun position (Meeus, with refraction). Azimuth is clockwise from north. Within 0.06 degrees of the NREL algorithm.
sun_position <- function(time, latitude, longitude) {
  d <- as.numeric(time) / 86400 + 2440587.5 - 2451545
  T <- (d + 69 / 86400) / 36525
  L <- 280.46646 + T * (36000.76983 + T * 0.0003032); M <- (357.52911 + T * (35999.05029 - 0.0001537 * T)) * .rad
  C <- sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T)) + sin(2 * M) * (0.019993 - 0.000101 * T) + sin(3 * M) * 0.000289
  om <- (125.04 - 1934.136 * T) * .rad
  lam <- (L + C - 0.00569 - 0.00478 * sin(om)) * .rad
  eps <- (23.4392911 - 0.0130042 * T + 0.00256 * cos(om)) * .rad
  ra <- atan2(cos(eps) * sin(lam), cos(lam)); dec <- asin(sin(eps) * sin(lam))
  h <- (280.46061837 + 360.98564736629 * d + longitude) * .rad - ra
  p <- latitude * .rad
  el <- asin(pmin(1, pmax(-1, sin(p) * sin(dec) + cos(p) * cos(dec) * cos(h)))) / .rad - 0.0024 * cos(p)
  az <- (atan2(sin(h), cos(h) * sin(p) - tan(dec) * cos(p)) / .rad + 180) %% 360
  data.frame(zenith = 90 - el - ifelse(el > -0.8333, 0.97 * 1.02 / (60 * tan((el + 10.3 / (el + 5.11)) * .rad)), 0), azimuth = az)
}

# The middle of the sunlit part of each period, so that sunrise and sunset are not judged by a moment when the sun is down
sunlit_middle <- function(period_start, minutes, latitude, longitude) {
  t0 <- as.numeric(period_start); n <- max(6, minutes); at <- (seq_len(n) - 0.5) * minutes * 60 / n
  sum_t <- up <- numeric(length(t0))
  for (a in at) { on <- sun_position(t0 + a, latitude, longitude)$zenith < 90; sum_t <- sum_t + on * a; up <- up + on }
  as.POSIXct(t0 + ifelse(up > 0, sum_t / pmax(up, 1), minutes * 30), origin = "1970-01-01", tz = "UTC")
}

# Rotation and orientation of a single-axis tracker (Anderson and Mikofski, NREL/TP-5K00-76626).
# axis_azimuth is clockwise from north. A positive angle leans clockwise around it: west for an axis that points south (180), east for 0.
tracker_position <- function(zenith, azimuth, axis_azimuth = 180, axis_tilt = 0, max_angle = 60, backtrack = TRUE, gcr = 0.4) {
  z <- zenith * .rad; a <- (azimuth - axis_azimuth) * .rad; b <- axis_tilt * .rad
  x <- sin(z) * sin(a); y <- sin(z) * cos(a) * sin(b) + cos(z) * cos(b)
  angle <- atan2(x, y)
  if (backtrack) {
    k <- abs(cos(angle)) / gcr
    angle <- angle - ifelse(k < 1, sign(angle) * acos(pmin(1, k)), 0)
  }
  angle <- pmax(-max_angle, pmin(max_angle, angle / .rad)); angle[zenith >= 90] <- NA
  r <- angle * .rad
  tilt <- acos(cos(r) * cos(b)) / .rad
  data.frame(angle, tilt, azimuth = (axis_azimuth + atan2(sin(r), cos(r) * sin(b)) / .rad) %% 360)
}

.perez <- matrix(c(-0.008, 0.588, -0.062, -0.060, 0.072, -0.022, 0.130, 0.683, -0.151, -0.019, 0.066, -0.029, 0.330, 0.487, -0.221, 0.055, -0.064, -0.026, 0.568, 0.187, -0.295, 0.109, -0.152, -0.014,
  0.873, -0.392, -0.362, 0.226, -0.462, 0.001, 1.132, -1.237, -0.412, 0.288, -0.823, 0.056, 1.060, -1.600, -0.359, 0.264, -1.127, 0.131, 0.678, -0.327, -0.250, 0.156, -1.377, 0.251), ncol = 6, byrow = TRUE)

# Irradiance on a tilted plane, in W/m2, before reflection and soiling losses
plane_irradiance <- function(tilt, azimuth, zenith, sun_azimuth, ghi, dni, dhi, time, albedo = 0.2, model = c("perez", "haydavies")) {
  model <- match.arg(model)
  s <- tilt * .rad; z <- zenith * .rad
  cos_aoi <- pmax(0, cos(z) * cos(s) + sin(z) * sin(s) * cos((sun_azimuth - azimuth) * .rad))
  g <- 2 * pi * (as.POSIXlt(time, tz = "UTC")$yday) / 365
  extra <- 1366.1 * (1.00011 + 0.034221 * cos(g) + 0.00128 * sin(g) + 0.000719 * cos(2 * g) + 0.000077 * sin(2 * g))
  if (model == "haydavies") {
    ai <- dni / extra
    sky <- dhi * (ai * cos_aoi / pmax(cos(z), 0.01745) + (1 - ai) * (1 + cos(s)) / 2)
  } else {
    airmass <- 1 / (cos(z) + 0.50572 * (96.07995 - pmin(zenith, 90))^-1.6364)
    k <- 1.041 * z^3; delta <- dhi * airmass / extra
    e <- ifelse(dhi > 0, ((dhi + dni) / dhi + k) / (1 + k), 1)
    f <- .perez[findInterval(e, c(1.065, 1.23, 1.5, 1.95, 2.8, 4.5, 6.2)) + 1, , drop = FALSE]
    f1 <- pmax(0, f[, 1] + f[, 2] * delta + f[, 3] * z); f2 <- f[, 4] + f[, 5] * delta + f[, 6] * z
    sky <- pmax(0, dhi * ((1 - f1) * (1 + cos(s)) / 2 + f1 * cos_aoi / pmax(cos(z), cos(85 * .rad)) + f2 * sin(s)))
  }
  data.frame(beam = dni * cos_aoi, sky = sky, ground = ghi * albedo * (1 - cos(s)) / 2)
}

.zone <- function(time_zone, longitude) if (is.null(time_zone) || is.na(time_zone)) round(longitude / 15) else time_zone
# Clock time of a place, as a POSIXct that reads as if it were UTC. time_zone is a name such as Europe/Madrid, or hours from UTC.
.local <- function(time, time_zone) {
  if (is.numeric(time_zone)) return(time + time_zone * 3600)
  as.POSIXct(format(time, tz = time_zone, "%Y-%m-%d %H:%M:%S"), tz = "UTC")
}
# The start of a local date, in UTC. Times with a clock are taken as UTC when they end in Z.
.instant <- function(x, time_zone) {
  if (inherits(x, "POSIXct")) return(x)
  x <- as.character(x)
  if (grepl("Z$", x)) return(as.POSIXct(sub("T", " ", sub("Z$", "", x)), tz = "UTC", tryFormats = c("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M")))
  if (is.numeric(time_zone)) return(as.POSIXct(x, tz = "UTC") - time_zone * 3600)
  out <- as.POSIXct(x, tz = time_zone); attr(out, "tzone") <- "UTC"; out
}

.minutes <- function(data) {
  if (!is.null(data$period_end)) return(stats::median(as.numeric(difftime(data$period_end, data$period_start, units = "mins"))))
  min(diff(sort(unique(as.numeric(data$period_start))))) / 60
}

# Hourly, daily, monthly or yearly values. From daily on, irradiance in W/m2 becomes irradiation in kWh/m2 on the site's own dates,
# and complete_percent says how much of the period had data. Missing values are never filled in.
aggregate_periods <- function(data, resolution = c("monthly", "daily", "hourly", "yearly"), time_zone = 0) {
  resolution <- match.arg(resolution)
  if (!nrow(data)) stop("There is no data to summarise.")
  minutes <- .minutes(data); hourly <- resolution == "hourly"
  ids <- intersect(c("site_id", "site_name"), names(data)); values <- setdiff(names(data)[vapply(data, is.numeric, TRUE)], c(ids, "complete_percent"))
  # A value that is always empty, or an angle, has no useful mean over a day
  if (!hourly) values <- setdiff(values, grep("_deg$", values, value = TRUE))
  clock <- if (hourly) data$period_start else .local(data$period_start, time_zone)
  key <- switch(resolution, hourly = trunc(clock, "hours"), daily = trunc(clock, "days"), monthly = as.POSIXct(format(clock, "%Y-%m-01"), tz = "UTC"), yearly = as.POSIXct(format(clock, "%Y-01-01"), tz = "UTC"))
  key <- as.POSIXct(key); group <- paste(if (length(ids)) data[[ids[1]]], as.numeric(key))
  first <- !duplicated(group); n <- as.vector(table(factor(group, group[first])))
  sum_by <- function(v) as.vector(rowsum(v, factor(group, group[first]), na.rm = TRUE))
  start <- key[first]
  end <- switch(resolution, hourly = start + 3600, daily = start + 86400, monthly = as.POSIXct(format(start + 32 * 86400, "%Y-%m-01"), tz = "UTC"), yearly = as.POSIXct(format(start + 367 * 86400, "%Y-01-01"), tz = "UTC"))
  out <- c(as.list(data[first, ids, drop = FALSE]), if (hourly) list(period_start = start, period_end = end) else list(period_start = as.Date(start), period_end = as.Date(end)))
  span <- if (hourly || is.numeric(time_zone)) as.numeric(end) - as.numeric(start) else as.numeric(.each(end, time_zone)) - as.numeric(.each(start, time_zone))
  main <- if ("ghi_w_m2" %in% values) !is.na(data$ghi_w_m2) else rep(TRUE, nrow(data))
  out$complete_percent <- round(100 * sum_by(as.numeric(main)) * minutes * 60 / span, 1)
  for (v in values) {
    count <- sum_by(as.numeric(!is.na(data[[v]]))); total <- sum_by(data[[v]]); total[count == 0] <- NA
    if (!hourly && grepl("_w_m2$", v)) out[[sub("_w_m2$", "_kwh_m2", v)]] <- total * minutes / 60000
    else if (grepl("_mm$", v)) out[[v]] <- total
    else out[[v]] <- total / count
  }
  as.data.frame(out, check.names = FALSE)
}
.each <- function(dates, time_zone) do.call(c, lapply(format(dates, "%Y-%m-%d"), .instant, time_zone))

# Irradiance on a single-axis tracker from GHI with DNI, DHI or both. Adds tracker_angle_deg and poa_w_m2.
# minutes is the length of each period. Set stamps = "end" if period_start really holds the end of each period.
transpose_tracker <- function(data, latitude, longitude, axis_azimuth = 180, axis_tilt = 0, max_angle = 60, backtrack = TRUE, gcr = 0.4,
                              albedo = 0.2, model = c("perez", "haydavies"), minutes = .minutes(data), stamps = c("start", "end"), parts = FALSE) {
  model <- match.arg(model); stamps <- match.arg(stamps)
  start <- data$period_start - (stamps == "end") * minutes * 60
  at <- sunlit_middle(start, minutes, latitude, longitude); sun <- sun_position(at, latitude, longitude)
  up <- pmax(0, cos(sun$zenith * .rad)); low <- sun$zenith > 87
  ghi <- data$ghi_w_m2; dni <- data$dni_w_m2; dhi <- data$dhi_w_m2
  if (is.null(dni) && is.null(dhi)) stop("GHI alone is not enough. Add DNI or DHI.")
  if (is.null(dhi)) dhi <- pmax(0, ghi - dni * up)
  if (is.null(dni)) dni <- ifelse(low, 0, pmax(0, ghi - dhi) / pmax(up, 0.01))
  tr <- tracker_position(sun$zenith, sun$azimuth, axis_azimuth, axis_tilt, max_angle, backtrack, gcr)
  plane <- plane_irradiance(tr$tilt, tr$azimuth, sun$zenith, sun$azimuth, ghi, dni, dhi, at, albedo, model)
  night <- sun$zenith >= 90 | (ghi <= 0)
  plane[!is.na(night) & night, ] <- 0
  data$tracker_angle_deg <- tr$angle
  data$poa_w_m2 <- rowSums(plane)
  if (parts) data[c("poa_beam_w_m2", "poa_sky_w_m2", "poa_ground_w_m2")] <- plane
  data
}

package com.example.ui.auth

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.LightMode
import androidx.compose.material.icons.filled.Public
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.core.auth.GoogleCredentialHelper
import com.example.core.auth.GoogleCredentialPickResult
import com.example.core.network.ApiConfig
import com.example.ui.adaptive.OcongAdaptiveDialog
import com.example.ui.adaptive.rememberAdaptiveLayoutSpec
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText
import kotlinx.coroutines.launch

@Composable
fun AuthScreen(
  uiState: AuthUiState,
  onSelectTab: (AuthTab) -> Unit,
  onToggleAdminMode: (Boolean) -> Unit,
  onLoginEmailChange: (String) -> Unit,
  onLoginPasswordChange: (String) -> Unit,
  onToggleLoginPasswordVisible: () -> Unit,
  onSubmitLogin: () -> Unit,
  onRegEmailChange: (String) -> Unit,
  onRegPasswordChange: (String) -> Unit,
  onRegConfirmChange: (String) -> Unit,
  onRegOtpChange: (String) -> Unit,
  onToggleRegPasswordVisible: () -> Unit,
  onToggleRegConfirmVisible: () -> Unit,
  onSendOtp: () -> Unit,
  onSubmitRegister: () -> Unit,
  onAdminEmailChange: (String) -> Unit,
  onAdminPasswordChange: (String) -> Unit,
  onAdminConfirmChange: (String) -> Unit,
  onToggleAdminPasswordVisible: () -> Unit,
  onToggleAdminConfirmVisible: () -> Unit,
  onSubmitAdminAuth: () -> Unit,
  onGoogleClick: (mode: String) -> Unit = {},
  onGoogleSignInStarted: () -> Unit = {},
  onGoogleCredentialResult: (GoogleCredentialPickResult, String) -> Unit = { _, _ -> },
  onGoogleSignInUnavailable: (String) -> Unit = {},
  onDismissGoogleLinkDialog: () -> Unit,
  onGoogleLinkTokenChange: (String) -> Unit,
  onGoogleLinkPasswordChange: (String) -> Unit,
  onSubmitGoogleLink: () -> Unit,
  onToggleTheme: () -> Unit,
  onOpenForgotPasswordDialog: (String) -> Unit = {},
  onDismissForgotPasswordDialog: () -> Unit = {},
  onForgotEmailChange: (String) -> Unit = {},
  onForgotOtpChange: (String) -> Unit = {},
  onForgotNewPasswordChange: (String) -> Unit = {},
  onForgotConfirmPasswordChange: (String) -> Unit = {},
  onToggleForgotNewPasswordVisible: () -> Unit = {},
  onToggleForgotConfirmVisible: () -> Unit = {},
  onSendForgotOtp: () -> Unit = {},
  onSubmitForgotPassword: () -> Unit = {},
  isNativeGoogleReady: Boolean =
    ApiConfig.NATIVE_GOOGLE_ID_TOKEN_ENDPOINT_READY && ApiConfig.GOOGLE_WEB_CLIENT_ID.isNotBlank(),
  googleServerClientId: String = ApiConfig.GOOGLE_WEB_CLIENT_ID,
  requestGoogleIdToken: suspend (android.content.Context, String) -> GoogleCredentialPickResult =
    GoogleCredentialHelper::requestGoogleIdToken,
) {
  val ocongColors = LocalOcongColors.current
  val context = LocalContext.current
  val coroutineScope = rememberCoroutineScope()

  val launchGoogleSignIn: (String) -> Unit = { mode ->
    onGoogleClick(mode)
    when {
      !uiState.isOnline -> {
        onGoogleSignInUnavailable("Tidak ada koneksi internet. Cek jaringan kamu lalu coba lagi.")
      }
      !isNativeGoogleReady -> {
        onGoogleSignInUnavailable(
          "Login Google belum dapat digunakan saat ini. Silakan masuk dengan email dan password.",
        )
      }
      else -> {
        onGoogleSignInStarted()
        coroutineScope.launch {
          try {
            val pickResult = requestGoogleIdToken(context, googleServerClientId)
            onGoogleCredentialResult(pickResult, mode)
          } catch (e: kotlinx.coroutines.CancellationException) {
            onGoogleSignInUnavailable(
              "Proses login Google terhenti karena layar dimuat ulang. Silakan coba lagi.",
            )
            throw e
          }
        }
      }
    }
  }

  BackHandler(
    enabled =
      uiState.isAdminMode ||
        uiState.googleLinkDialog.isVisible ||
        uiState.forgotPasswordDialog.isVisible,
  ) {
    when {
      uiState.forgotPasswordDialog.isVisible -> onDismissForgotPasswordDialog()
      uiState.googleLinkDialog.isVisible -> onDismissGoogleLinkDialog()
      uiState.isAdminMode -> onToggleAdminMode(false)
    }
  }

  BoxWithConstraints(
    modifier =
      Modifier
        .fillMaxSize()
        .background(ocongColors.bgMain)
        .systemBarsPadding()
        .imePadding(),
  ) {
    val spec = rememberAdaptiveLayoutSpec(maxWidth, maxHeight)
    val twoColLandscape = spec.useTwoColumnForm && spec.isLandscape
    val horizontalPad = if (maxWidth < 380.dp) 14.dp else 20.dp
    val verticalPad = if (spec.isShortHeight) 10.dp else 16.dp
    val cardPad = if (spec.isShortHeight) 16.dp else 22.dp

    val brandHeaderAndAdminRow: @Composable (compact: Boolean) -> Unit = { compact ->
      Column(verticalArrangement = Arrangement.spacedBy(if (compact) 10.dp else 14.dp)) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
          Image(
            painter = painterResource(id = R.drawable.ic_ocong_brand_logo),
            contentDescription = stringResource(R.string.cd_app_logo),
            modifier = Modifier.size(if (compact) 42.dp else 48.dp).clip(RoundedCornerShape(12.dp)),
          )
          Column(modifier = Modifier.weight(1f)) {
            Text(
              text = stringResource(R.string.app_name),
              style = if (compact) MaterialTheme.typography.titleLarge else MaterialTheme.typography.headlineSmall,
              color = ocongColors.textPrimary,
            )
            Text(
              text = stringResource(R.string.app_subtitle),
              style = MaterialTheme.typography.bodySmall,
              color = ocongColors.textSecondary,
            )
          }
        }

        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.End,
        ) {
          OutlinedButton(
            onClick = { onToggleAdminMode(!uiState.isAdminMode) },
            modifier = Modifier.heightIn(min = 48.dp).testTag("toggle_admin_mode_button"),
            shape = RoundedCornerShape(12.dp),
            border = BorderStroke(1.dp, ocongColors.border),
            colors =
              ButtonDefaults.outlinedButtonColors(
                containerColor =
                  if (uiState.isAdminMode) MaterialTheme.colorScheme.primaryContainer
                  else ocongColors.bgInput,
                contentColor = ocongColors.textPrimary,
              ),
          ) {
            Icon(
              imageVector =
                if (uiState.isAdminMode) Icons.AutoMirrored.Filled.ArrowBack
                else Icons.Filled.Shield,
              contentDescription = stringResource(R.string.cd_admin_shield),
              modifier = Modifier.size(16.dp),
            )
            Spacer(modifier = Modifier.width(8.dp))
            Text(
              text =
                if (uiState.isAdminMode) stringResource(R.string.btn_user_mode)
                else stringResource(R.string.btn_admin_mode),
              style = MaterialTheme.typography.labelMedium,
            )
          }
        }
      }
    }

    val authFormContent: @Composable () -> Unit = {
      Column(verticalArrangement = Arrangement.spacedBy(if (spec.isShortHeight) 10.dp else 14.dp)) {
        if (!uiState.isAdminMode) {
          Surface(
            shape = RoundedCornerShape(12.dp),
            color = ocongColors.bgInput,
            border = BorderStroke(1.dp, ocongColors.borderSubtle),
          ) {
            Row(
              modifier = Modifier.fillMaxWidth().padding(4.dp),
              horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
              AuthTabItem(
                label = stringResource(R.string.tab_login),
                selected = uiState.selectedTab == AuthTab.LOGIN,
                onClick = { onSelectTab(AuthTab.LOGIN) },
                modifier = Modifier.weight(1f).testTag("tab_login"),
              )
              AuthTabItem(
                label = stringResource(R.string.tab_register),
                selected = uiState.selectedTab == AuthTab.REGISTER,
                onClick = { onSelectTab(AuthTab.REGISTER) },
                modifier = Modifier.weight(1f).testTag("tab_register"),
              )
            }
          }
        }

        AnimatedVisibility(visible = !uiState.authError.isNullOrBlank()) {
          Surface(
            shape = RoundedCornerShape(12.dp),
            color = ocongColors.dangerBg,
            border = BorderStroke(1.dp, ocongColors.danger.copy(alpha = 0.45f)),
          ) {
            Text(
              text = uiState.authError.orEmpty(),
              style = MaterialTheme.typography.bodySmall,
              color = ocongColors.danger,
              modifier = Modifier.fillMaxWidth().padding(12.dp),
            )
          }
        }

        AnimatedVisibility(visible = !uiState.infoBanner.isNullOrBlank()) {
          Surface(
            shape = RoundedCornerShape(12.dp),
            color = ocongColors.successBg,
            border = BorderStroke(1.dp, ocongColors.success.copy(alpha = 0.45f)),
          ) {
            Text(
              text = uiState.infoBanner.orEmpty(),
              style = MaterialTheme.typography.bodySmall,
              color = ocongColors.success,
              modifier = Modifier.fillMaxWidth().padding(12.dp),
            )
          }
        }

        when {
          uiState.isAdminMode ->
            AdminLoginSection(
              uiState = uiState,
              onEmailChange = onAdminEmailChange,
              onPasswordChange = onAdminPasswordChange,
              onConfirmChange = onAdminConfirmChange,
              onTogglePasswordVisible = onToggleAdminPasswordVisible,
              onToggleConfirmVisible = onToggleAdminConfirmVisible,
              onSubmit = onSubmitAdminAuth,
            )
          uiState.selectedTab == AuthTab.LOGIN ->
            UserLoginSection(
              uiState = uiState,
              onEmailChange = onLoginEmailChange,
              onPasswordChange = onLoginPasswordChange,
              onTogglePasswordVisible = onToggleLoginPasswordVisible,
              onOpenForgotPassword = { onOpenForgotPasswordDialog(uiState.loginEmail) },
              onSubmitLogin = onSubmitLogin,
              onGoogleLogin = { launchGoogleSignIn("login") },
              onSwitchToRegister = { onSelectTab(AuthTab.REGISTER) },
            )
          else ->
            UserRegisterSection(
              uiState = uiState,
              onEmailChange = onRegEmailChange,
              onPasswordChange = onRegPasswordChange,
              onConfirmChange = onRegConfirmChange,
              onOtpChange = onRegOtpChange,
              onTogglePasswordVisible = onToggleRegPasswordVisible,
              onToggleConfirmVisible = onToggleRegConfirmVisible,
              onSendOtp = onSendOtp,
              onSubmitRegister = onSubmitRegister,
              onGoogleRegister = { launchGoogleSignIn("register") },
              onSwitchToLogin = { onSelectTab(AuthTab.LOGIN) },
            )
        }
      }
    }

    Column(
      modifier =
        Modifier
          .fillMaxSize()
          .verticalScroll(rememberScrollState())
          .padding(horizontal = horizontalPad, vertical = verticalPad),
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      Row(
        modifier = Modifier.widthIn(max = if (twoColLandscape) 980.dp else 480.dp).fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        ConnectivityPill(isOnline = uiState.isOnline)

        IconButton(
          onClick = onToggleTheme,
          modifier = Modifier.size(48.dp).testTag("theme_toggle_button"),
        ) {
          Icon(
            imageVector = if (uiState.isDarkTheme) Icons.Filled.LightMode else Icons.Filled.DarkMode,
            contentDescription = "Ubah tema tampilan",
            tint = ocongColors.textSecondary,
          )
        }
      }

      Spacer(modifier = Modifier.height(if (spec.isShortHeight) 8.dp else 12.dp))

      if (twoColLandscape) {
        Row(
          modifier = Modifier.widthIn(max = 980.dp).fillMaxWidth().testTag("auth_landscape_two_column"),
          horizontalArrangement = Arrangement.spacedBy(16.dp),
          verticalAlignment = Alignment.Top,
        ) {
          Surface(
            modifier = Modifier.weight(0.85f),
            shape = RoundedCornerShape(18.dp),
            color = ocongColors.bgSidebar,
            border = BorderStroke(1.dp, ocongColors.border),
          ) {
            Box(modifier = Modifier.padding(cardPad)) {
              brandHeaderAndAdminRow(spec.isShortHeight)
            }
          }

          Surface(
            modifier = Modifier.weight(1.15f),
            shape = RoundedCornerShape(18.dp),
            color = ocongColors.bgSidebar,
            border = BorderStroke(1.dp, ocongColors.border),
          ) {
            Box(modifier = Modifier.padding(cardPad)) {
              authFormContent()
            }
          }
        }
      } else {
        Surface(
          modifier = Modifier.widthIn(max = 480.dp).fillMaxWidth(),
          shape = RoundedCornerShape(18.dp),
          color = ocongColors.bgSidebar,
          border = BorderStroke(1.dp, ocongColors.border),
        ) {
          Column(
            modifier = Modifier.padding(cardPad),
            verticalArrangement = Arrangement.spacedBy(16.dp),
          ) {
            brandHeaderAndAdminRow(spec.isShortHeight)
            authFormContent()
          }
        }
      }

      Spacer(modifier = Modifier.height(if (spec.isShortHeight) 12.dp else 24.dp))
    }
  }

  // Google Link Verification Dialog (POST /api/auth/google/link)
  if (uiState.googleLinkDialog.isVisible) {
    val dlg = uiState.googleLinkDialog
    OcongAdaptiveDialog(
      onDismissRequest = onDismissGoogleLinkDialog,
      title = stringResource(R.string.google_link_title),
      actions = {
        TextButton(
          onClick = onDismissGoogleLinkDialog,
          modifier = Modifier.heightIn(min = 48.dp),
        ) {
          Text(stringResource(R.string.cancel))
        }
        Button(
          onClick = onSubmitGoogleLink,
          enabled = !dlg.isSubmitting,
          modifier = Modifier.heightIn(min = 48.dp).testTag("google_link_submit_button"),
        ) {
          if (dlg.isSubmitting) {
            CircularProgressIndicator(
              modifier = Modifier.size(18.dp),
              strokeWidth = 2.dp,
              color = MaterialTheme.colorScheme.onPrimary,
            )
          } else {
            Text(stringResource(R.string.google_link_submit))
          }
        }
      },
    ) {
      Column(
        modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        Text(
          text =
            if (dlg.email.isNotBlank()) {
              "Akun ${dlg.email} sudah terdaftar. Masukkan password Chat Ocong kamu untuk menghubungkan login Google."
            } else {
              "Masukkan password akun Chat Ocong untuk menghubungkan akun Google."
            },
          style = MaterialTheme.typography.bodySmall,
          color = ocongColors.textSecondary,
        )
        if (!dlg.errorMessage.isNullOrBlank()) {
          Text(
            text = dlg.errorMessage,
            style = MaterialTheme.typography.bodySmall,
            color = ocongColors.danger,
          )
        }
        if (dlg.linkToken.isBlank()) {
          OutlinedTextField(
            value = dlg.linkToken,
            onValueChange = onGoogleLinkTokenChange,
            label = { Text("Link Token") },
            placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_auth_google_link_token)) },
            singleLine = true,
            modifier = Modifier.fillMaxWidth().testTag("google_link_token_input"),
            colors = ocongTextFieldColors(),
          )
        }
        OutlinedTextField(
          value = dlg.password,
          onValueChange = onGoogleLinkPasswordChange,
          label = { Text("Password Akun Chat Ocong") },
          placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_auth_google_link_password)) },
          singleLine = true,
          visualTransformation = PasswordVisualTransformation(),
          modifier = Modifier.fillMaxWidth().testTag("google_link_password_input"),
          colors = ocongTextFieldColors(),
        )
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.End,
        ) {
          TextButton(
            onClick = {
              onDismissGoogleLinkDialog()
              onOpenForgotPasswordDialog(dlg.email)
            },
            modifier = Modifier.heightIn(min = 48.dp).testTag("google_link_forgot_button"),
          ) {
            Text(stringResource(R.string.btn_forgot_create_password))
          }
        }
      }
    }
  }

  // Forgot / Create Password via Email OTP Dialog
  if (uiState.forgotPasswordDialog.isVisible) {
    val fp = uiState.forgotPasswordDialog
    OcongAdaptiveDialog(
      onDismissRequest = onDismissForgotPasswordDialog,
      title = stringResource(R.string.forgot_password_title),
      actions = {
        TextButton(
          onClick = onDismissForgotPasswordDialog,
          modifier = Modifier.heightIn(min = 48.dp),
        ) {
          Text(stringResource(R.string.cancel))
        }
        Button(
          onClick = onSubmitForgotPassword,
          enabled = !fp.isSubmitting && uiState.isOnline,
          modifier = Modifier.heightIn(min = 48.dp).testTag("forgot_submit_button"),
        ) {
          if (fp.isSubmitting) {
            CircularProgressIndicator(
              modifier = Modifier.size(18.dp),
              strokeWidth = 2.dp,
              color = MaterialTheme.colorScheme.onPrimary,
            )
          } else {
            Text(stringResource(R.string.forgot_password_submit))
          }
        }
      },
    ) {
      Column(
        modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        Text(
          text = "Masukkan Email / Gmail akun untuk menerima kode OTP 6 digit dan mengatur password baru atau membuat password pertama kali.",
          style = MaterialTheme.typography.bodySmall,
          color = ocongColors.textSecondary,
        )
        if (!fp.errorMessage.isNullOrBlank()) {
          Text(
            text = fp.errorMessage,
            style = MaterialTheme.typography.bodySmall,
            color = ocongColors.danger,
          )
        }
        OutlinedTextField(
          value = fp.email,
          onValueChange = onForgotEmailChange,
          label = { Text(stringResource(R.string.label_gmail_email)) },
          placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_forgot_email)) },
          singleLine = true,
          keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
          modifier = Modifier.fillMaxWidth().testTag("forgot_email_input"),
          colors = ocongTextFieldColors(),
        )
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.spacedBy(8.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          OutlinedTextField(
            value = fp.otp,
            onValueChange = onForgotOtpChange,
            label = { Text(stringResource(R.string.label_otp)) },
            placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_forgot_otp)) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Next),
            modifier = Modifier.weight(1f).testTag("forgot_otp_input"),
            colors = ocongTextFieldColors(),
          )
          OutlinedButton(
            onClick = onSendForgotOtp,
            enabled = !fp.isSendingOtp && fp.otpCooldownSeconds == 0 && uiState.isOnline,
            modifier = Modifier.heightIn(min = 52.dp).testTag("forgot_send_otp_button"),
            shape = RoundedCornerShape(12.dp),
            border = BorderStroke(1.dp, ocongColors.border),
          ) {
            if (fp.isSendingOtp) {
              CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
            } else if (fp.otpCooldownSeconds > 0) {
              Text("${fp.otpCooldownSeconds}s")
            } else {
              Text(stringResource(R.string.btn_send_otp))
            }
          }
        }
        if (!fp.otpStatusHint.isNullOrBlank()) {
          Text(
            text = fp.otpStatusHint,
            style = MaterialTheme.typography.bodySmall,
            color = ocongColors.success,
          )
        }
        OutlinedTextField(
          value = fp.newPassword,
          onValueChange = onForgotNewPasswordChange,
          label = { Text("Password Baru (min. 8 karakter, huruf & angka)") },
          placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_forgot_new_password)) },
          singleLine = true,
          visualTransformation =
            if (fp.newPasswordVisible) VisualTransformation.None
            else PasswordVisualTransformation(),
          trailingIcon = {
            IconButton(onClick = onToggleForgotNewPasswordVisible, modifier = Modifier.size(48.dp)) {
              Icon(
                imageVector =
                  if (fp.newPasswordVisible) Icons.Filled.VisibilityOff
                  else Icons.Filled.Visibility,
                contentDescription = stringResource(R.string.cd_toggle_password),
              )
            }
          },
          keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Next),
          modifier = Modifier.fillMaxWidth().testTag("forgot_new_pw_input"),
          colors = ocongTextFieldColors(),
        )
        OutlinedTextField(
          value = fp.confirmPassword,
          onValueChange = onForgotConfirmPasswordChange,
          label = { Text(stringResource(R.string.label_confirm_password)) },
          placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_forgot_confirm_password)) },
          singleLine = true,
          visualTransformation =
            if (fp.confirmPasswordVisible) VisualTransformation.None
            else PasswordVisualTransformation(),
          trailingIcon = {
            IconButton(onClick = onToggleForgotConfirmVisible, modifier = Modifier.size(48.dp)) {
              Icon(
                imageVector =
                  if (fp.confirmPasswordVisible) Icons.Filled.VisibilityOff
                  else Icons.Filled.Visibility,
                contentDescription = stringResource(R.string.cd_toggle_password),
              )
            }
          },
          keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
          modifier = Modifier.fillMaxWidth().testTag("forgot_confirm_pw_input"),
          colors = ocongTextFieldColors(),
        )
      }
    }
  }
}

@Composable
private fun UserLoginSection(
  uiState: AuthUiState,
  onEmailChange: (String) -> Unit,
  onPasswordChange: (String) -> Unit,
  onTogglePasswordVisible: () -> Unit,
  onOpenForgotPassword: () -> Unit,
  onSubmitLogin: () -> Unit,
  onGoogleLogin: () -> Unit,
  onSwitchToRegister: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
    OutlinedTextField(
      value = uiState.loginEmail,
      onValueChange = onEmailChange,
      label = { Text(stringResource(R.string.label_email)) },
      placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_auth_login_email)) },
      singleLine = true,
      keyboardOptions =
        KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
      modifier = Modifier.fillMaxWidth().testTag("login_email_input"),
      shape = RoundedCornerShape(12.dp),
      colors = ocongTextFieldColors(),
    )

    OutlinedTextField(
      value = uiState.loginPassword,
      onValueChange = onPasswordChange,
      label = { Text(stringResource(R.string.label_password)) },
      placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_auth_login_password)) },
      singleLine = true,
      visualTransformation =
        if (uiState.loginPasswordVisible) VisualTransformation.None
        else PasswordVisualTransformation(),
      trailingIcon = {
        IconButton(
          onClick = onTogglePasswordVisible,
          modifier = Modifier.size(48.dp),
        ) {
          Icon(
            imageVector =
              if (uiState.loginPasswordVisible) Icons.Filled.VisibilityOff
              else Icons.Filled.Visibility,
            contentDescription = stringResource(R.string.cd_toggle_password),
          )
        }
      },
      keyboardOptions =
        KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
      modifier = Modifier.fillMaxWidth().testTag("login_password_input"),
      shape = RoundedCornerShape(12.dp),
      colors = ocongTextFieldColors(),
    )

    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.End,
    ) {
      TextButton(
        onClick = onOpenForgotPassword,
        modifier = Modifier.heightIn(min = 48.dp).testTag("forgot_password_button"),
      ) {
        Text(stringResource(R.string.btn_forgot_create_password))
      }
    }

    Button(
      onClick = onSubmitLogin,
      enabled = !uiState.isSubmitting && uiState.isOnline,
      modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("login_submit_button"),
      shape = RoundedCornerShape(12.dp),
    ) {
      if (uiState.isSubmitting) {
        CircularProgressIndicator(
          modifier = Modifier.size(20.dp),
          strokeWidth = 2.dp,
          color = MaterialTheme.colorScheme.onPrimary,
        )
      } else {
        Text(stringResource(R.string.btn_login_submit))
      }
    }

    OrDivider()

    OutlinedButton(
      onClick = onGoogleLogin,
      enabled = !uiState.isSigningInWithGoogle && uiState.isOnline,
      modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("google_login_button"),
      shape = RoundedCornerShape(12.dp),
      border = BorderStroke(1.dp, ocongColors.border),
      colors =
        ButtonDefaults.outlinedButtonColors(
          containerColor = ocongColors.bgInput,
          contentColor = ocongColors.textPrimary,
        ),
    ) {
      if (uiState.isSigningInWithGoogle) {
        CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
      } else {
        Text("G", fontWeight = FontWeight.Bold, color = ocongColors.accent)
        Spacer(modifier = Modifier.width(10.dp))
        Text(stringResource(R.string.btn_google_continue))
      }
    }

    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.Center,
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Text(
        text = "Belum punya akun?",
        style = MaterialTheme.typography.bodySmall,
        color = ocongColors.textSecondary,
      )
      TextButton(
        onClick = onSwitchToRegister,
        modifier = Modifier.heightIn(min = 48.dp).testTag("go_register_button"),
      ) {
        Text("Daftar dulu")
      }
    }
  }
}

@Composable
private fun UserRegisterSection(
  uiState: AuthUiState,
  onEmailChange: (String) -> Unit,
  onPasswordChange: (String) -> Unit,
  onConfirmChange: (String) -> Unit,
  onOtpChange: (String) -> Unit,
  onTogglePasswordVisible: () -> Unit,
  onToggleConfirmVisible: () -> Unit,
  onSendOtp: () -> Unit,
  onSubmitRegister: () -> Unit,
  onGoogleRegister: () -> Unit,
  onSwitchToLogin: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
    OutlinedButton(
      onClick = onGoogleRegister,
      enabled = !uiState.isSigningInWithGoogle && uiState.isOnline,
      modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("google_register_button"),
      shape = RoundedCornerShape(12.dp),
      border = BorderStroke(1.dp, ocongColors.border),
      colors =
        ButtonDefaults.outlinedButtonColors(
          containerColor = ocongColors.bgInput,
          contentColor = ocongColors.textPrimary,
        ),
    ) {
      if (uiState.isSigningInWithGoogle) {
        CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
      } else {
        Text("G", fontWeight = FontWeight.Bold, color = ocongColors.accent)
        Spacer(modifier = Modifier.width(10.dp))
        Text(stringResource(R.string.btn_google_register))
      }
    }

    OrDivider()

    OutlinedTextField(
      value = uiState.regEmail,
      onValueChange = onEmailChange,
      label = { Text(stringResource(R.string.label_gmail_email)) },
      placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_auth_reg_email)) },
      singleLine = true,
      keyboardOptions =
        KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
      modifier = Modifier.fillMaxWidth().testTag("reg_email_input"),
      shape = RoundedCornerShape(12.dp),
      colors = ocongTextFieldColors(),
    )

    OutlinedTextField(
      value = uiState.regPassword,
      onValueChange = onPasswordChange,
      label = { Text("Password (min. 8 karakter, huruf & angka)") },
      placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_auth_reg_password)) },
      singleLine = true,
      visualTransformation =
        if (uiState.regPasswordVisible) VisualTransformation.None
        else PasswordVisualTransformation(),
      trailingIcon = {
        IconButton(onClick = onTogglePasswordVisible, modifier = Modifier.size(48.dp)) {
          Icon(
            imageVector =
              if (uiState.regPasswordVisible) Icons.Filled.VisibilityOff
              else Icons.Filled.Visibility,
            contentDescription = stringResource(R.string.cd_toggle_password),
          )
        }
      },
      keyboardOptions =
        KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Next),
      modifier = Modifier.fillMaxWidth().testTag("reg_password_input"),
      shape = RoundedCornerShape(12.dp),
      colors = ocongTextFieldColors(),
    )

    OutlinedTextField(
      value = uiState.regConfirmPassword,
      onValueChange = onConfirmChange,
      label = { Text(stringResource(R.string.label_confirm_password)) },
      placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_auth_reg_confirm)) },
      singleLine = true,
      visualTransformation =
        if (uiState.regConfirmVisible) VisualTransformation.None
        else PasswordVisualTransformation(),
      trailingIcon = {
        IconButton(onClick = onToggleConfirmVisible, modifier = Modifier.size(48.dp)) {
          Icon(
            imageVector =
              if (uiState.regConfirmVisible) Icons.Filled.VisibilityOff
              else Icons.Filled.Visibility,
            contentDescription = stringResource(R.string.cd_toggle_password),
          )
        }
      },
      keyboardOptions =
        KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Next),
      modifier = Modifier.fillMaxWidth().testTag("reg_confirm_input"),
      shape = RoundedCornerShape(12.dp),
      colors = ocongTextFieldColors(),
    )

    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(8.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      OutlinedTextField(
        value = uiState.regOtp,
        onValueChange = onOtpChange,
        label = { Text(stringResource(R.string.label_otp)) },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_auth_reg_otp)) },
        singleLine = true,
        keyboardOptions =
          KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
        modifier = Modifier.weight(1f).testTag("reg_otp_input"),
        shape = RoundedCornerShape(12.dp),
        colors = ocongTextFieldColors(),
      )

      OutlinedButton(
        onClick = onSendOtp,
        enabled = !uiState.isSendingOtp && uiState.otpCooldownSeconds == 0 && uiState.isOnline,
        modifier = Modifier.heightIn(min = 52.dp).testTag("send_otp_button"),
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, ocongColors.border),
      ) {
        if (uiState.isSendingOtp) {
          CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
        } else if (uiState.otpCooldownSeconds > 0) {
          Text("${uiState.otpCooldownSeconds}s")
        } else {
          Text(stringResource(R.string.btn_send_otp))
        }
      }
    }

    if (!uiState.otpStatusHint.isNullOrBlank()) {
      Text(
        text = uiState.otpStatusHint,
        style = MaterialTheme.typography.bodySmall,
        color = ocongColors.success,
      )
    }

    Button(
      onClick = onSubmitRegister,
      enabled = !uiState.isSubmitting && uiState.isOnline,
      modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("register_submit_button"),
      shape = RoundedCornerShape(12.dp),
    ) {
      if (uiState.isSubmitting) {
        CircularProgressIndicator(
          modifier = Modifier.size(20.dp),
          strokeWidth = 2.dp,
          color = MaterialTheme.colorScheme.onPrimary,
        )
      } else {
        Text(stringResource(R.string.btn_register_submit))
      }
    }

    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.Center,
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Text(
        text = "Sudah punya akun?",
        style = MaterialTheme.typography.bodySmall,
        color = ocongColors.textSecondary,
      )
      TextButton(
        onClick = onSwitchToLogin,
        modifier = Modifier.heightIn(min = 48.dp).testTag("go_login_button"),
      ) {
        Text("Login di sini")
      }
    }
  }
}

@Composable
private fun AdminLoginSection(
  uiState: AuthUiState,
  onEmailChange: (String) -> Unit,
  onPasswordChange: (String) -> Unit,
  onConfirmChange: (String) -> Unit,
  onTogglePasswordVisible: () -> Unit,
  onToggleConfirmVisible: () -> Unit,
  onSubmit: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
    Surface(
      shape = RoundedCornerShape(12.dp),
      color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.45f),
      border = BorderStroke(1.dp, ocongColors.accent.copy(alpha = 0.45f)),
    ) {
      Row(
        modifier = Modifier.fillMaxWidth().padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        Icon(
          imageVector = Icons.Filled.Shield,
          contentDescription = stringResource(R.string.cd_admin_shield),
          tint = ocongColors.accent,
          modifier = Modifier.size(18.dp),
        )
        Text(
          text =
            if (uiState.adminSetupRequired) {
              "Aktivasi Admin Pertama Kali · Buat password Admin untuk Cloudflare D1"
            } else {
              "Mode Login Admin · Akses langsung database Cloudflare D1"
            },
          style = MaterialTheme.typography.bodySmall,
          color = ocongColors.textPrimary,
        )
      }
    }

    OutlinedTextField(
      value = uiState.adminEmail,
      onValueChange = onEmailChange,
      label = { Text("Email Admin") },
      placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_auth_admin_email)) },
      singleLine = true,
      keyboardOptions =
        KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
      modifier = Modifier.fillMaxWidth().testTag("admin_email_input"),
      shape = RoundedCornerShape(12.dp),
      colors = ocongTextFieldColors(),
    )

    OutlinedTextField(
      value = uiState.adminPassword,
      onValueChange = onPasswordChange,
      label = {
        Text(
          if (uiState.adminSetupRequired) "Buat Password Admin Baru"
          else "Password Admin",
        )
      },
      placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_auth_admin_password)) },
      singleLine = true,
      visualTransformation =
        if (uiState.adminPasswordVisible) VisualTransformation.None
        else PasswordVisualTransformation(),
      trailingIcon = {
        IconButton(onClick = onTogglePasswordVisible, modifier = Modifier.size(48.dp)) {
          Icon(
            imageVector =
              if (uiState.adminPasswordVisible) Icons.Filled.VisibilityOff
              else Icons.Filled.Visibility,
            contentDescription = stringResource(R.string.cd_toggle_password),
          )
        }
      },
      keyboardOptions =
        KeyboardOptions(
          keyboardType = KeyboardType.Password,
          imeAction = if (uiState.adminSetupRequired) ImeAction.Next else ImeAction.Done,
        ),
      modifier = Modifier.fillMaxWidth().testTag("admin_password_input"),
      shape = RoundedCornerShape(12.dp),
      colors = ocongTextFieldColors(),
    )

    if (uiState.adminSetupRequired) {
      OutlinedTextField(
        value = uiState.adminConfirmPassword,
        onValueChange = onConfirmChange,
        label = { Text("Konfirmasi Password Admin") },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_auth_admin_confirm)) },
        singleLine = true,
        visualTransformation =
          if (uiState.adminConfirmVisible) VisualTransformation.None
          else PasswordVisualTransformation(),
        trailingIcon = {
          IconButton(onClick = onToggleConfirmVisible, modifier = Modifier.size(48.dp)) {
            Icon(
              imageVector =
                if (uiState.adminConfirmVisible) Icons.Filled.VisibilityOff
                else Icons.Filled.Visibility,
              contentDescription = stringResource(R.string.cd_toggle_password),
            )
          }
        },
        keyboardOptions =
          KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
        modifier = Modifier.fillMaxWidth().testTag("admin_confirm_input"),
        shape = RoundedCornerShape(12.dp),
        colors = ocongTextFieldColors(),
      )
    }

    Button(
      onClick = onSubmit,
      enabled = !uiState.isSubmitting && !uiState.isCheckingAdminStatus && uiState.isOnline,
      modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("admin_submit_button"),
      shape = RoundedCornerShape(12.dp),
    ) {
      if (uiState.isSubmitting || uiState.isCheckingAdminStatus) {
        CircularProgressIndicator(
          modifier = Modifier.size(20.dp),
          strokeWidth = 2.dp,
          color = MaterialTheme.colorScheme.onPrimary,
        )
      } else {
        Text(
          if (uiState.adminSetupRequired) "Aktifkan & Masuk Admin"
          else "Masuk sebagai Admin",
        )
      }
    }
  }
}

@Composable
private fun AuthTabItem(
  label: String,
  selected: Boolean,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  Surface(
    onClick = onClick,
    modifier = modifier.heightIn(min = 48.dp),
    shape = RoundedCornerShape(10.dp),
    color = if (selected) ocongColors.bgElevated else ocongColors.bgInput,
    border = if (selected) BorderStroke(1.dp, ocongColors.border) else null,
  ) {
    Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(vertical = 10.dp)) {
      Text(
        text = label,
        style = MaterialTheme.typography.labelLarge,
        color = if (selected) ocongColors.textPrimary else ocongColors.textSecondary,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
      )
    }
  }
}

@Composable
private fun OrDivider() {
  val ocongColors = LocalOcongColors.current
  Row(
    modifier = Modifier.fillMaxWidth(),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    HorizontalDivider(modifier = Modifier.weight(1f), color = ocongColors.border)
    Text(
      text = "ATAU",
      style = MaterialTheme.typography.labelSmall,
      color = ocongColors.textMuted,
    )
    HorizontalDivider(modifier = Modifier.weight(1f), color = ocongColors.border)
  }
}

@Composable
fun ConnectivityPill(isOnline: Boolean) {
  val ocongColors = LocalOcongColors.current
  Surface(
    shape = RoundedCornerShape(999.dp),
    color = if (isOnline) ocongColors.successBg else ocongColors.warningBg,
    border =
      BorderStroke(
        1.dp,
        (if (isOnline) ocongColors.success else ocongColors.warning).copy(alpha = 0.45f),
      ),
  ) {
    Row(
      modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
      Icon(
        imageVector = if (isOnline) Icons.Filled.Public else Icons.Filled.CloudOff,
        contentDescription = stringResource(R.string.cd_network_status),
        tint = if (isOnline) ocongColors.success else ocongColors.warning,
        modifier = Modifier.size(14.dp),
      )
      Text(
        text = if (isOnline) "Online · Worker Aktif" else "Offline · Lokal Saja",
        style = MaterialTheme.typography.labelMedium,
        color = if (isOnline) ocongColors.success else ocongColors.warning,
      )
    }
  }
}

@Composable
private fun ocongTextFieldColors() =
  OutlinedTextFieldDefaults.colors(
    focusedContainerColor = LocalOcongColors.current.bgInput,
    unfocusedContainerColor = LocalOcongColors.current.bgInput,
    focusedBorderColor = LocalOcongColors.current.accent,
    unfocusedBorderColor = LocalOcongColors.current.border,
    focusedTextColor = LocalOcongColors.current.textPrimary,
    unfocusedTextColor = LocalOcongColors.current.textPrimary,
    focusedLabelColor = LocalOcongColors.current.accent,
    unfocusedLabelColor = LocalOcongColors.current.textSecondary,
    focusedPlaceholderColor = LocalOcongColors.current.textMuted,
    unfocusedPlaceholderColor = LocalOcongColors.current.textMuted,
  )

# ZAP Scanning Report

ZAP by [Checkmarx](https://checkmarx.com/).


## Summary of Alerts

| Risk Level | Number of Alerts |
| --- | --- |
| High | 0 |
| Medium | 1 |
| Low | 4 |
| Informational | 4 |




## Insights

| Level | Reason | Site | Description | Statistic |
| --- | --- | --- | --- | --- |
| Medium | Exceeded High | http://127.0.0.1:3000 | Percentage of responses with status code 4xx | 99 % |
| Low | Warning |  | ZAP errors logged - see the zap.log file for details | 1,129    |
| Low | Warning |  | ZAP warnings logged - see the zap.log file for details | 93    |
| Info | Informational |  | Percentage of network failures | 1 % |
| Info | Informational | http://127.0.0.1:3000 | Percentage of responses with status code 2xx | 1 % |
| Info | Informational | http://127.0.0.1:3000 | Percentage of endpoints with content type application/json | 99 % |
| Info | Informational | http://127.0.0.1:3000 | Percentage of endpoints with method DELETE | 4 % |
| Info | Informational | http://127.0.0.1:3000 | Percentage of endpoints with method GET | 60 % |
| Info | Informational | http://127.0.0.1:3000 | Percentage of endpoints with method PATCH | 5 % |
| Info | Informational | http://127.0.0.1:3000 | Percentage of endpoints with method POST | 27 % |
| Info | Informational | http://127.0.0.1:3000 | Percentage of endpoints with method PUT | 2 % |
| Info | Informational | http://127.0.0.1:3000 | Count of total endpoints | 3,307    |







## Alerts

| Name | Risk Level | Number of Instances |
| --- | --- | --- |
| CSP: style-src unsafe-inline | Medium | 1 |
| A Server Error response code was returned by the server | Low | 6 |
| Cookie No HttpOnly Flag | Low | 1 |
| Server Leaks Information via "X-Powered-By" HTTP Response Header Field(s) | Low | 5 |
| Unexpected Content-Type was returned | Low | 15 |
| A Client Error response code was returned by the server | Informational | 3533 |
| Authentication Request Identified | Informational | 4 |
| Information Disclosure - Sensitive Information in URL | Informational | 5 |
| Session Management Response Identified | Informational | 2 |




## Alert Detail



### [ CSP: style-src unsafe-inline ](https://www.zaproxy.org/docs/alerts/10055/)



##### Medium (High)

### Description

Content Security Policy (CSP) is an added layer of security that helps to detect and mitigate certain types of attacks. Including (but not limited to) Cross Site Scripting (XSS), and data injection attacks. These attacks are used for everything from data theft to site defacement or distribution of malware. CSP provides a set of standard HTTP headers that allow website owners to declare approved sources of content that browsers should be allowed to load on that page — covered types are JavaScript, CSS, HTML frames, fonts, images and embeddable objects such as Java applets, ActiveX, audio and video files.

* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/app/begin
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/app/begin`
  * Method: `GET`
  * Parameter: `Content-Security-Policy`
  * Attack: ``
  * Evidence: `default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
  * Other Info: `style-src includes unsafe-inline.`


Instances: 1

### Solution

Ensure that your web server, application server, load balancer, etc. is properly configured to set the Content-Security-Policy header.

### Reference


* [ https://www.w3.org/TR/CSP/ ](https://www.w3.org/TR/CSP/)
* [ https://caniuse.com/#search=content+security+policy ](https://caniuse.com/#search=content+security+policy)
* [ https://content-security-policy.com/ ](https://content-security-policy.com/)
* [ https://github.com/HtmlUnit/htmlunit-csp ](https://github.com/HtmlUnit/htmlunit-csp)
* [ https://web.dev/articles/csp#resource-options ](https://web.dev/articles/csp#resource-options)


#### CWE Id: [ 693 ](https://cwe.mitre.org/data/definitions/693.html)


#### WASC Id: 15

#### Source ID: 3

### [ A Server Error response code was returned by the server ](https://www.zaproxy.org/docs/alerts/100000/)



##### Low (High)

### Description

A response code of 503 was returned by the server.
This may indicate that the application is failing to handle unexpected input correctly.
Raised by the 'Alert on HTTP Response Code Error' script

* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/google/callback%3Fstate=Oklahoma
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/google/callback (state)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `503`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/google/callback/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/google/callback/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `503`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/postal-codes/2654762561617978015
  * Node Name: `http://127.0.0.1:3000/api/v1/postal-codes/2654762561617978015`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `502`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-portal/session%3Ftoken=%2522%252Bresponse.write%2528230%252C417*96%252C807%2529%252B%2522
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-portal/session (token)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `500`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/request
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/request ()({email,method})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `503`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/request/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/request/ ()({email,method})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `503`
  * Other Info: ``


Instances: 6

### Solution



### Reference



#### CWE Id: [ 388 ](https://cwe.mitre.org/data/definitions/388.html)


#### WASC Id: 20

#### Source ID: 4

### [ Cookie No HttpOnly Flag ](https://www.zaproxy.org/docs/alerts/10010/)



##### Low (Medium)

### Description

A cookie has been set without the HttpOnly flag, which means that the cookie can be accessed by JavaScript. If a malicious script can be run on this page then the cookie will be accessible and can be transmitted to another site. If this is a session cookie then session hijacking may be possible.

* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/configuration
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/configuration`
  * Method: `GET`
  * Parameter: `csrf_token`
  * Attack: ``
  * Evidence: `Set-Cookie: csrf_token`
  * Other Info: ``


Instances: 1

### Solution

Ensure that the HttpOnly flag is set for all cookies.

### Reference


* [ https://owasp.org/www-community/HttpOnly ](https://owasp.org/www-community/HttpOnly)


#### CWE Id: [ 1004 ](https://cwe.mitre.org/data/definitions/1004.html)


#### WASC Id: 13

#### Source ID: 3

### [ Server Leaks Information via "X-Powered-By" HTTP Response Header Field(s) ](https://www.zaproxy.org/docs/alerts/10037/)



##### Low (Medium)

### Description

The web/application server is leaking information via one or more "X-Powered-By" HTTP response headers. Access to such information may facilitate attackers identifying other frameworks/components your web application is reliant upon and the vulnerabilities such components may be subject to.

* URL: http://127.0.0.1:3000/api/v1/customers/addresses/addressId
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/addresses/addressId ()({"label":"Warehouse","isBilling":true,"isShipping":true,"isDefaultShipping":true,"line1":"John Doe","line2":"John Doe","city":East Romaineburgh,"state":Oklahoma,"postalCode":"John Doe","country":"John Doe","gstin":"John Doe","phone":9999999999,"isActive":true})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `X-Powered-By: Express`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/contacts/contactId
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/contacts/contactId ()({"name":"ZAP","designation":"Purchase manager","email":zaproxy@example.com,"phone":9999999999,"isPrimary":true,"isActive":true})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `X-Powered-By: Express`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id/addresses
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id/addresses ()({"label":"Warehouse","isBilling":true,"isShipping":true,"isDefaultShipping":true,"line1":"John Doe","line2":"John Doe","city":East Romaineburgh,"state":Oklahoma,"postalCode":"John Doe","country":"John Doe","gstin":"John Doe","phone":9999999999,"isActive":true})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `X-Powered-By: Express`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id/contacts
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id/contacts ()({"name":"ZAP","designation":"Purchase manager","email":zaproxy@example.com,"phone":9999999999,"isPrimary":true,"isActive":true})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `X-Powered-By: Express`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/mapping
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/mapping ()({"mapping":"{"sku":0,"name":1}","profileName":"John Doe","defaultShopId":"John Doe","effectiveDate":"John Doe"})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `X-Powered-By: Express`
  * Other Info: ``


Instances: 5

### Solution

Ensure that your web server, application server, load balancer, etc. is configured to suppress "X-Powered-By" headers.

### Reference


* [ https://owasp.org/www-project-web-security-testing-guide/v42/4-Web_Application_Security_Testing/01-Information_Gathering/08-Fingerprint_Web_Application_Framework ](https://owasp.org/www-project-web-security-testing-guide/v42/4-Web_Application_Security_Testing/01-Information_Gathering/08-Fingerprint_Web_Application_Framework)
* [ https://www.troyhunt.com/shhh-dont-let-your-response-headers/ ](https://www.troyhunt.com/shhh-dont-let-your-response-headers/)


#### CWE Id: [ 497 ](https://cwe.mitre.org/data/definitions/497.html)


#### WASC Id: 13

#### Source ID: 3

### [ Unexpected Content-Type was returned ](https://www.zaproxy.org/docs/alerts/100001/)



##### Low (High)

### Description

A Content-Type of text/html was returned by the server.
This is not one of the types expected to be returned by an API.
Raised by the 'Alert on Unexpected Content Types' script

* URL: http://127.0.0.1:3000
  * Node Name: `http://127.0.0.1:3000`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `text/html`
  * Other Info: ``
* URL: http://127.0.0.1:3000/
  * Node Name: `http://127.0.0.1:3000/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `text/html`
  * Other Info: ``
* URL: http://127.0.0.1:3000/4215845679029313536
  * Node Name: `http://127.0.0.1:3000/4215845679029313536`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `text/html`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api
  * Node Name: `http://127.0.0.1:3000/api`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `text/html`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/
  * Node Name: `http://127.0.0.1:3000/api/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `text/html`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/7161300052182790020
  * Node Name: `http://127.0.0.1:3000/api/7161300052182790020`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `text/html`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/app/begin
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/app/begin`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `text/html`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/app/begin/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/app/begin/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `text/html`
  * Other Info: ``
* URL: http://127.0.0.1:3000/computeMetadata/v1/
  * Node Name: `http://127.0.0.1:3000/computeMetadata/v1/ ()({sourceAccountId,targetAccountId,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `text/html`
  * Other Info: ``
* URL: http://127.0.0.1:3000/latest/meta-data/
  * Node Name: `http://127.0.0.1:3000/latest/meta-data/ ()({sourceAccountId,targetAccountId,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `text/html`
  * Other Info: ``
* URL: http://127.0.0.1:3000/metadata/instance
  * Node Name: `http://127.0.0.1:3000/metadata/instance ()({sourceAccountId,targetAccountId,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `text/html`
  * Other Info: ``
* URL: http://127.0.0.1:3000/metadata/v1
  * Node Name: `http://127.0.0.1:3000/metadata/v1 ()({sourceAccountId,targetAccountId,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `text/html`
  * Other Info: ``
* URL: http://127.0.0.1:3000/opc/v1/instance/
  * Node Name: `http://127.0.0.1:3000/opc/v1/instance/ ()({sourceAccountId,targetAccountId,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `text/html`
  * Other Info: ``
* URL: http://127.0.0.1:3000/opc/v2/instance/
  * Node Name: `http://127.0.0.1:3000/opc/v2/instance/ ()({sourceAccountId,targetAccountId,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `text/html`
  * Other Info: ``
* URL: http://127.0.0.1:3000/openstack/latest/meta_data.json
  * Node Name: `http://127.0.0.1:3000/openstack/latest/meta_data.json ()({sourceAccountId,targetAccountId,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `text/html`
  * Other Info: ``


Instances: 15

### Solution



### Reference




#### Source ID: 4

### [ A Client Error response code was returned by the server ](https://www.zaproxy.org/docs/alerts/100000/)



##### Informational (High)

### Description

A response code of 401 was returned by the server.
This may indicate that the application is failing to handle unexpected input correctly.
Raised by the 'Alert on HTTP Response Code Error' script

* URL: http://127.0.0.1:3000/api/v1/accounting/assets/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements/importId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements/importId`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements/importId/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements/importId/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-rules/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-rules/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-rules/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-rules/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/billing-plans/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/billing-plans/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/billing-plans/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/billing-plans/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/exchange-rates/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/exchange-rates/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/exchange-rates/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/exchange-rates/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/credentials
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/credentials`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/credentials/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/credentials/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/monthly-distributions/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/monthly-distributions/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/monthly-distributions/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/monthly-distributions/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-types/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-types/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-types/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-types/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/shareholders/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/shareholders/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/shareholders/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/shareholders/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/luts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/luts/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/luts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/luts/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/rules/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/rules/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/rules/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/rules/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/16a/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/16a/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/16a/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/16a/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/allocations/allocationId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/allocations/allocationId`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/allocations/allocationId/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/allocations/allocationId/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/devices/id
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/devices/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/devices/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/devices/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/id
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/sessions/id
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/sessions/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/sessions/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/sessions/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/google/connect
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/google/connect`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/google/connect/
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/google/connect/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/id
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/companies/id
  * Node Name: `http://127.0.0.1:3000/api/v1/companies/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/companies/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/companies/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/customer-groups/id
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/customer-groups/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/customer-groups/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/customer-groups/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/sales-persons/id
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/sales-persons/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/sales-persons/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/sales-persons/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/territories/id
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/territories/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/territories/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/territories/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/addresses/addressId
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/addresses/addressId`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/addresses/addressId/
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/addresses/addressId/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/contacts/contactId
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/contacts/contactId`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/contacts/contactId/
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/contacts/contactId/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/deviceId
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/deviceId ()({deviceId})`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/deviceId/
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/deviceId/ ()({deviceId})`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id%3Frevision=1.2
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id (revision)`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues/id
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/mapping-profiles/id
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/mapping-profiles/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/mapping-profiles/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/mapping-profiles/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/secrets/ZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/secrets/ZAP`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/secrets/ZAP/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/secrets/ZAP/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs/id
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/id
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/tasks/key/skip
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/tasks/key/skip`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/tasks/key/skip/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/tasks/key/skip/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/modules/key
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/modules/key`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/modules/key/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/modules/key/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/modules/key
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/modules/key`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/modules/key/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/modules/key/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/id
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/profiles/id
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/profiles/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/profiles/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/profiles/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/items/itemId
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/items/itemId`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/items/itemId/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/items/itemId/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/id
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/rules/id
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/rules/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/rules/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/rules/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes/id
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes/values/valueId
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes/values/valueId`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes/values/valueId/
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes/values/valueId/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id/image
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id/image`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id/image/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id/image/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/saved-filters/id
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/saved-filters/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/saved-filters/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/saved-filters/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/images/imageId
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/images/imageId`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/images/imageId/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/images/imageId/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/document-series/shops/shopId/docType
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/document-series/shops/shopId/docType`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/document-series/shops/shopId/docType/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/document-series/shops/shopId/docType/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops/id
  * Node Name: `http://127.0.0.1:3000/api/v1/shops/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/shops/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/storage-locations/id
  * Node Name: `http://127.0.0.1:3000/api/v1/storage-locations/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/storage-locations/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/storage-locations/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/addresses/addressId
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/addresses/addressId`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/addresses/addressId/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/addresses/addressId/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/contacts/contactId
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/contacts/contactId`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/contacts/contactId/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/contacts/contactId/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/id
  * Node Name: `http://127.0.0.1:3000/api/v1/users/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/users/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/policies/id
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/policies/id`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/policies/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/policies/id/`
  * Method: `DELETE`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000
  * Node Name: `http://127.0.0.1:3000`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/
  * Node Name: `http://127.0.0.1:3000/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/4215845679029313536
  * Node Name: `http://127.0.0.1:3000/4215845679029313536`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api
  * Node Name: `http://127.0.0.1:3000/api`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/
  * Node Name: `http://127.0.0.1:3000/api/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/7161300052182790020
  * Node Name: `http://127.0.0.1:3000/api/7161300052182790020`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1
  * Node Name: `http://127.0.0.1:3000/api/v1`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/
  * Node Name: `http://127.0.0.1:3000/api/v1/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/6953141015017260108
  * Node Name: `http://127.0.0.1:3000/api/v1/6953141015017260108`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/8449404227174883138
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/8449404227174883138`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/account-merges
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/account-merges`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/account-merges/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/account-merges/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/account-merges/2356712076583762435
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/account-merges/2356712076583762435`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/account-merges/preview%3FsourceAccountId=sourceAccountId&targetAccountId=targetAccountId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/account-merges/preview (sourceAccountId,targetAccountId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/account-merges/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/account-merges/preview/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/accounts
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/accounts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/accounts/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/accounts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/accounts/7137818283136042106
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/accounts/7137818283136042106`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/actuator/health
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/actuator/health`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/asset-categories
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/asset-categories`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/asset-categories/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/asset-categories/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/asset-categories/4690669947119044295
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/asset-categories/4690669947119044295`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/asset-categories/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/asset-categories/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/asset-categories/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/asset-categories/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/asset-categories/id/1316910118381922950
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/asset-categories/id/1316910118381922950`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/asset-categories/id/bill-lines
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/asset-categories/id/bill-lines`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/asset-categories/id/bill-lines/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/asset-categories/id/bill-lines/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets%3Fstatus=DRAFT&categoryId=categoryId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets (categoryId,status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/5180137542986494363
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/5180137542986494363`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/depreciation
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/depreciation`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/depreciation/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/depreciation/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/depreciation/6746481202289908366
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/depreciation/6746481202289908366`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/id/3132345401523441829
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/id/3132345401523441829`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/income-tax-depreciation
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/income-tax-depreciation`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/income-tax-depreciation%3FfiscalYearId=fiscalYearId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/income-tax-depreciation (fiscalYearId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/income-tax-depreciation/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/income-tax-depreciation/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/income-tax-depreciation/3498364916533049896
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/income-tax-depreciation/3498364916533049896`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/income-tax-depreciation/csv%3FfiscalYearId=fiscalYearId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/income-tax-depreciation/csv (fiscalYearId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/income-tax-depreciation/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/income-tax-depreciation/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/reconciliation
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/reconciliation`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/reconciliation/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/reconciliation/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/3000608330986803402
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/3000608330986803402`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/1060099271607174473
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/1060099271607174473`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements/1156986611258732537
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements/1156986611258732537`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/transactions%3Ffrom=2026-11-01&to=2026-11-30&status=UNRECONCILED&take=1.2
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/transactions (from,status,take,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/transactions/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/transactions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees%3Fkind=GIVEN&status=ACTIVE&expiringWithinDays=1.2
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees (expiringWithinDays,kind,status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/2207739086197566659
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/2207739086197566659`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/6240826425245945797
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/6240826425245945797`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/581958040787213005
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/581958040787213005`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/4329542801109822416
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/4329542801109822416`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/3510314329952445724
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/3510314329952445724`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/clearance
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/clearance`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/clearance%3Ffrom=2026-11-01&to=2026-11-30&status=ALL
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/clearance (from,status,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/clearance/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/clearance/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/clearance/6320083639985434942
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/clearance/6320083639985434942`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/clearance/csv%3Ffrom=2026-11-01&to=2026-11-30&status=ALL
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/clearance/csv (from,status,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/clearance/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/clearance/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/cleared
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/cleared`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/cleared/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/cleared/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/lines%3Fstatus=UNRECONCILED&from=2026-11-01&to=2026-11-30&take=1.2
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/lines (from,status,take,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/lines/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/lines/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/statement%3FasOf=2026-11-30
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/statement (asOf)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/statement/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/statement/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/1629990733752295929
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/1629990733752295929`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/510979722574751707
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/510979722574751707`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/suggestions
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/suggestions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/suggestions/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/suggestions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-rules
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-rules`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-rules/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-rules/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-rules/8963785124185135422
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-rules/8963785124185135422`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/billing-plans
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/billing-plans`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/billing-plans/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/billing-plans/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/billing-plans/2886593154074915047
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/billing-plans/2886593154074915047`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry%3Ffrom=from&to=to&shopId=shopId&status=POSTED&take=1.2
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry (from,shopId,status,take,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry%3Ffrom=from&to=to&shopId=shopId&status=POSTED&take=1.2+AND+1%253D1+--+
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry (from,shopId,status,take,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/6763741507254786954
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/6763741507254786954`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/from-bill
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/from-bill`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/from-bill/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/from-bill/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/from-bill/7999766039927391501
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/from-bill/7999766039927391501`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/from-bill/billId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/from-bill/billId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/from-bill/billId/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/from-bill/billId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/id/5871155957272406817
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/id/5871155957272406817`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets%3FfiscalYearId=fiscalYearId&status=DRAFT
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets (fiscalYearId,status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/8121499731194810668
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/8121499731194810668`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/id/2288683306761620106
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/id/2288683306761620106`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/variance
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/variance`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/variance%3FfiscalYearId=fiscalYearId&costCenterId=costCenterId&through=2026-11
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/variance (costCenterId,fiscalYearId,through)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/variance/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/variance/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/variance/8692514387520987241
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/variance/8692514387520987241`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/variance/csv%3FfiscalYearId=fiscalYearId&costCenterId=costCenterId&through=2026-11
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/variance/csv (costCenterId,fiscalYearId,through)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/variance/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/variance/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates/1366306611577669128
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates/1366306611577669128`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id/7087182559319892881
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id/7087182559319892881`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cost-centers
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cost-centers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cost-centers/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cost-centers/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/currencies
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/currencies`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/currencies/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/currencies/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/deferred
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/deferred`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/deferred%3Fkind=REVENUE&status=ACTIVE
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/deferred (kind,status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/deferred/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/deferred/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/deferred/7308922242367592586
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/deferred/7308922242367592586`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/deferred/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/deferred/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/deferred/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/deferred/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/einvoices
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/einvoices`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/einvoices%3Fstatus=PENDING&documentType=INVOICE&registrationId=registrationId&take=1.2
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/einvoices (documentType,registrationId,status,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/einvoices/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/einvoices/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/einvoices/6933597542815547527
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/einvoices/6933597542815547527`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/einvoices/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/einvoices/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/einvoices/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/einvoices/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/einvoices/id/2263913377093172429
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/einvoices/id/2263913377093172429`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/exchange-rates
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/exchange-rates`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/exchange-rates%3Fcurrency=USD
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/exchange-rates (currency)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/exchange-rates/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/exchange-rates/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/exchange-rates/127903088807638769
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/exchange-rates/127903088807638769`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/exchange-rates/lookup%3Fcurrency=USD&date=2026-11-15
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/exchange-rates/lookup (currency,date)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/exchange-rates/lookup/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/exchange-rates/lookup/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fiscal-years
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fiscal-years`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fiscal-years/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fiscal-years/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fiscal-years/6916885973896323614
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fiscal-years/6916885973896323614`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id/3029423105027903068
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id/3029423105027903068`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id/closing
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id/closing`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id/closing/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id/closing/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fx-revaluations
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fx-revaluations`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/7297851680353742909
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/7297851680353742909`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/id/539538060746804449
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/id/539538060746804449`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/3340187159718488633
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/3340187159718488633`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/gstin
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/gstin`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/gstin/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/gstin/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/gstin/1786716612072773877
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/gstin/1786716612072773877`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/party-gstins
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/party-gstins`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/party-gstins%3Ffilter=problems
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/party-gstins (filter)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/party-gstins/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/party-gstins/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/party-gstins/4011488222922277991
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/party-gstins/4011488222922277991`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/8320633908965308211
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/8320633908965308211`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/7261557192983266205
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/7261557192983266205`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/requests%3FregistrationId=registrationId&take=1.2
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/requests (registrationId,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/requests/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/requests/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/usage%3Fdays=1.2
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/usage (days)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/usage/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/usage/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/8419985951683642426
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/8419985951683642426`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr1
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr1`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr1%3Ffrom=2026-11-01&to=2026-11-30&registrationId=registrationId&shopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr1 (from,registrationId,shopId,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr1/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr1/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr1/3373068522744779477
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr1/3373068522744779477`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr1/json%3Fmonth=2026-11&registrationId=registrationId&shopId=shopId&itc=auto
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr1/json (itc,month,registrationId,shopId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr1/json/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr1/json/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b%3Ffrom=2026-11-01&to=2026-11-30&registrationId=registrationId&shopId=shopId&itc=auto
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b (from,itc,registrationId,shopId,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b%3Ffrom=2026-11-01&to=2026-11-30&registrationId=registrationId&shopId=shopId&itc=auto+AND+1%253D1+--+
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b (from,itc,registrationId,shopId,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/7703957006625870393
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/7703957006625870393`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings%3Fgstin=gstin
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings (gstin)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings/5593543630398793900
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings/5593543630398793900`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings/id/7938823694855267439
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings/id/7938823694855267439`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/json%3Fmonth=2026-11&registrationId=registrationId&shopId=shopId&itc=auto
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/json (itc,month,registrationId,shopId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/json/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/json/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary%3Ffrom=2026-11-01&to=2026-11-30&registrationId=registrationId&shopId=shopId&side=outward
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary (from,registrationId,shopId,side,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary%3Ffrom=2026-11-01&to=2026-11-30&registrationId=registrationId&shopId=shopId&side=outward+AND+1%253D1+--+
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary (from,registrationId,shopId,side,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary/1647399914823539954
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary/1647399914823539954`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary/csv%3Ffrom=2026-11-01&to=2026-11-30&registrationId=registrationId&shopId=shopId&side=outward
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary/csv (from,registrationId,shopId,side,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary/csv%3Ffrom=2026-11-01&to=2026-11-30&registrationId=registrationId&shopId=shopId&side=outward%2522+AND+%25221%2522%253D%25221%2522+--+
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary/csv (from,registrationId,shopId,side,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/hsn-summary/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register%3Ffrom=2026-11-01&to=2026-11-30&registrationId=registrationId&shopId=shopId&view=documents
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register (from,registrationId,shopId,to,view)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register%3Ffrom=2026-11-01&to=2026-11-30&registrationId=registrationId&shopId=shopId&view=documents+AND+1%253D1+--+
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register (from,registrationId,shopId,to,view)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register/3027392945491633122
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register/3027392945491633122`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register/csv%3Ffrom=2026-11-01&to=2026-11-30&registrationId=registrationId&shopId=shopId&view=documents
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register/csv (from,registrationId,shopId,to,view)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register/csv%3Ffrom=2026-11-01&to=2026-11-30&registrationId=registrationId&shopId=shopId&view=documents%2522+AND+%25221%2522%253D%25221%2522+--+
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register/csv (from,registrationId,shopId,to,view)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/purchase-register/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register%3Ffrom=2026-11-01&to=2026-11-30&registrationId=registrationId&shopId=shopId&view=documents
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register (from,registrationId,shopId,to,view)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register%3Ffrom=2026-11-01&to=2026-11-30&registrationId=registrationId&shopId=shopId&view=documents+AND+1%253D1+--+
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register (from,registrationId,shopId,to,view)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register/7692416449461933752
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register/7692416449461933752`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register/csv%3Ffrom=2026-11-01&to=2026-11-30&registrationId=registrationId&shopId=shopId&view=documents
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register/csv (from,registrationId,shopId,to,view)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register/csv%3Ffrom=2026-11-01&to=2026-11-30&registrationId=registrationId&shopId=shopId&view=documents%2522+AND+%25221%2522%253D%25221%2522+--+
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register/csv (from,registrationId,shopId,to,view)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/sales-register/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/1220648904567948978
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/1220648904567948978`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/2016086495359687039
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/2016086495359687039`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/candidates%3FdocumentId=documentId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/candidates (documentId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/candidates/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/candidates/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/csv
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/csv`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/2010417310208879431
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/2010417310208879431`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/1302121250581003128
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/1302121250581003128`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/health
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/health`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/health%3Ftake=take
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/health (take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/health/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/health/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/health/8527016748910596917
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/health/8527016748910596917`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/health/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/health/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/health/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/health/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/health/id/297626669674213368
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/health/id/297626669674213368`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/health/id/csv
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/health/id/csv`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/health/id/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/health/id/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/health/missing-vouchers
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/health/missing-vouchers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/health/missing-vouchers/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/health/missing-vouchers/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/2809484119847004183
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/2809484119847004183`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/112834930498339899
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/112834930498339899`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/open-invoices%3FshopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/open-invoices (shopId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/open-invoices/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/open-invoices/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries%3Fstatus=DRAFT&from=2026-04-01&to=2027-03-31
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries (from,status,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/6292704096738926952
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/6292704096738926952`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/approvers
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/approvers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/approvers/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/approvers/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/id/1679636639788973613
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/id/1679636639788973613`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/late-fees
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/late-fees`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/late-fees%3FinvoiceId=invoiceId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/late-fees (invoiceId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/late-fees/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/late-fees/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/late-fees/2901214046571352173
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/late-fees/2901214046571352173`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/late-fees/preview%3FshopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/late-fees/preview (shopId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/late-fees/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/late-fees/preview/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/modes-of-payment
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/modes-of-payment`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/modes-of-payment/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/modes-of-payment/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/modes-of-payment/2828554882411739606
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/modes-of-payment/2828554882411739606`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/monthly-distributions
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/monthly-distributions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/monthly-distributions/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/monthly-distributions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/monthly-distributions/174898292135157855
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/monthly-distributions/174898292135157855`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-balances
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-balances`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-balances/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-balances/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-balances/8825940231896133066
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-balances/8825940231896133066`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-invoices
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-invoices`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-invoices%3Fkind=INVOICE
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-invoices (kind)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-invoices/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-invoices/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-invoices/264042747208111323
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-invoices/264042747208111323`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries%3FpaymentType=RECEIVE&partyId=partyId&status=PENDING_APPROVAL&take=50
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries (partyId,paymentType,status,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/7492197003313814988
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/7492197003313814988`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/8805434918735700593
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/8805434918735700593`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations/3501139922242803983
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations/3501139922242803983`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations/allocationId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations/allocationId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations/allocationId/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations/allocationId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations/allocationId/1830464715727874965
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations/allocationId/1830464715727874965`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/outstanding%3FpaymentType=RECEIVE&partyId=partyId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/outstanding (partyId,paymentType)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/outstanding/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/outstanding/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders/8412284868299473279
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders/8412284868299473279`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders/id/2504046336479428167
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders/id/2504046336479428167`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders/id/csv
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders/id/csv`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders/id/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders/id/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders/payable%3FsupplierId=supplierId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders/payable (supplierId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders/payable/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders/payable/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-requests
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-requests`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-requests%3FinvoiceId=invoiceId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-requests (invoiceId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-requests/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-requests/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-requests/9187768961217435417
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-requests/9187768961217435417`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-requests/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-requests/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-requests/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-requests/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-requests/id/242416522528799472
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-requests/id/242416522528799472`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-schedules%3FdocumentType=INVOICE&documentId=documentId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-schedules (documentId,documentType)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-schedules/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-schedules/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/7185337216808062455
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/7185337216808062455`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/assignments%3FpartyType=CUSTOMER
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/assignments (partyType)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/assignments/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/assignments/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/id/325899785054917782
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/id/325899785054917782`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/periods
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/periods`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/periods/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/periods/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/periods/2723102925019697001
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/periods/2723102925019697001`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/readiness
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/readiness`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/readiness/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/readiness/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/3759020517261946468
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/3759020517261946468`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/1415379358577948675
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/1415379358577948675`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/runs
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/runs`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/runs/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/runs/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/runs/5652021542973501995
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/runs/5652021542973501995`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/runs/runId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/runs/runId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/runs/runId/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/runs/runId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/runs/runId/6197669648619896270
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/runs/runId/6197669648619896270`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/7029203124907349341
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/7029203124907349341`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/aging%3Fside=RECEIVABLE&basis=DUE_DATE&buckets=30,60,90,120&shopId=shopId&partyId=partyId&detail=true
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/aging (basis,buckets,detail,partyId,shopId,side)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/aging%3Fside=RECEIVABLE&basis=DUE_DATE&buckets=30,60,90,120&shopId=shopId&partyId=partyId&detail=true
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/aging (basis,buckets,detail,partyId,shopId,side)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/aging/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/aging/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/balance-sheet%3Ffrom=2026-04-01&to=2027-03-31&periodicity=YEARLY
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/balance-sheet (from,periodicity,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/balance-sheet/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/balance-sheet/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/branch-statements
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/branch-statements`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/branch-statements%3Ffrom=2026-04-01&to=2027-03-31&statement=PROFIT_AND_LOSS
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/branch-statements (from,statement,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/branch-statements/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/branch-statements/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/branch-statements/901042720192907950
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/branch-statements/901042720192907950`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/branch-statements/csv%3Ffrom=2026-04-01&to=2027-03-31&statement=PROFIT_AND_LOSS
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/branch-statements/csv (from,statement,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/branch-statements/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/branch-statements/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/cash-flow%3Ffrom=2026-04-01&to=2027-03-31
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/cash-flow (from,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/cash-flow/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/cash-flow/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/financial-ratios
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/financial-ratios`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/financial-ratios%3Ffrom=2026-04-01&to=2027-03-31
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/financial-ratios (from,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/financial-ratios/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/financial-ratios/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/financial-ratios/2489349026071103200
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/financial-ratios/2489349026071103200`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/financial-ratios/csv%3Ffrom=2026-04-01&to=2027-03-31
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/financial-ratios/csv (from,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/financial-ratios/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/financial-ratios/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/general-ledger%3Ffrom=2026-04-01&to=2027-03-31&accountId=accountId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/general-ledger (accountId,from,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/general-ledger/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/general-ledger/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/gross-profit
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/gross-profit`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/gross-profit%3Ffrom=2026-04-01&to=2027-03-31&groupBy=INVOICE&shopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/gross-profit (from,groupBy,shopId,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/gross-profit/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/gross-profit/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/gross-profit/8195466956623989110
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/gross-profit/8195466956623989110`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/gross-profit/csv%3Ffrom=2026-04-01&to=2027-03-31&groupBy=INVOICE&shopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/gross-profit/csv (from,groupBy,shopId,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/gross-profit/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/gross-profit/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/party-ledger%3Ffrom=2026-04-01&to=2027-03-31&partyType=CUSTOMER&partyId=partyId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/party-ledger (from,partyId,partyType,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/party-ledger/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/party-ledger/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/party-summary%3Ffrom=2026-04-01&to=2027-03-31&side=RECEIVABLE&shopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/party-summary (from,shopId,side,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/party-summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/party-summary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/profit-and-loss%3Ffrom=2026-04-01&to=2027-03-31&periodicity=YEARLY&shopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/profit-and-loss (from,periodicity,shopId,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/profit-and-loss/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/profit-and-loss/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/profitability
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/profitability`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/profitability%3Ffrom=2026-04-01&to=2027-03-31&dimension=SHOP
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/profitability (dimension,from,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/profitability/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/profitability/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/profitability/1776323377018191294
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/profitability/1776323377018191294`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/profitability/csv%3Ffrom=2026-04-01&to=2027-03-31&dimension=SHOP
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/profitability/csv (dimension,from,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/profitability/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/profitability/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/trial-balance%3Ffrom=2026-04-01&to=2027-03-31
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/trial-balance (from,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reports/trial-balance/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reports/trial-balance/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reposts
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reposts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reposts/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reposts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reposts/661359942411721765
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reposts/661359942411721765`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reposts/preview%3FdocumentType=INVOICE&documentId=documentId&number=INV-00042
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reposts/preview (documentId,documentType,number)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reposts/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reposts/preview/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-balance
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-balance`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-balance%3FasOf=2027-03-31
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-balance (asOf)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-balance/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-balance/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-balance/5280328924534703905
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-balance/5280328924534703905`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-balance/csv%3FasOf=2027-03-31
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-balance/csv (asOf)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-balance/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-balance/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-transfers
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-transfers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-transfers%3FshareholderId=shareholderId&shareTypeId=shareTypeId&from=2026-04-01&to=2027-03-31
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-transfers (from,shareTypeId,shareholderId,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-transfers/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-transfers/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-transfers/1112270488043676334
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-transfers/1112270488043676334`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-transfers/csv%3FshareholderId=shareholderId&shareTypeId=shareTypeId&from=2026-04-01&to=2027-03-31
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-transfers/csv (from,shareTypeId,shareholderId,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-transfers/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-transfers/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-transfers/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-transfers/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-transfers/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-transfers/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-transfers/id/7151906599061318485
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-transfers/id/7151906599061318485`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-types
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-types`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-types/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-types/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-types/3092756495300726330
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-types/3092756495300726330`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/shareholders
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/shareholders`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/shareholders/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/shareholders/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/shareholders/293543299259112599
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/shareholders/293543299259112599`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-runs
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-runs`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-runs/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-runs/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-runs/5235101059752507036
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-runs/5235101059752507036`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-runs/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-runs/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-runs/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-runs/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/7143327475377473450
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/7143327475377473450`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/7842975969474339100
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/7842975969474339100`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/run
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/run`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/run%3Ffrom=2026-04-01&to=2027-03-31&periodicity=YEARLY&shopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/run (from,periodicity,shopId,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/run/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/run/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/run/6405295081326937795
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/run/6405295081326937795`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/run/csv%3Ffrom=2026-04-01&to=2027-03-31&periodicity=YEARLY&shopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/run/csv (from,periodicity,shopId,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/run/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/run/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/3223289068829325173
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/3223289068829325173`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/customerId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/customerId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/customerId/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/customerId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/customerId/3463937381269386750
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/customerId/3463937381269386750`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/customerId/pdf%3Ffrom=2026-10-01&to=2026-10-31
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/customerId/pdf (from,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/customerId/pdf%3Ffrom=2026-10-01&to=www.google.com%253A80%252Fsearch%253Fq%253DZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/customerId/pdf (from,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/customerId/pdf/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/customerId/pdf/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/suppliers
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/suppliers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/suppliers/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/suppliers/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/suppliers/5997099629615974589
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/suppliers/5997099629615974589`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/suppliers/supplierId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/suppliers/supplierId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/suppliers/supplierId/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/suppliers/supplierId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/suppliers/supplierId/7219477844048765626
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/suppliers/supplierId/7219477844048765626`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/suppliers/supplierId/pdf%3Ffrom=2026-10-01&to=2026-10-31
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/suppliers/supplierId/pdf (from,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/suppliers/supplierId/pdf%3Ffrom=2026-10-01&to=www.google.com%253A80%252Fsearch%253Fq%253DZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/suppliers/supplierId/pdf (from,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statements/suppliers/supplierId/pdf/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statements/suppliers/supplierId/pdf/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/status
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/status`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/status/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/status/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/6749378139646465733
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/6749378139646465733`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/1108809099278812794
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/1108809099278812794`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/periods
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/periods`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/periods/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/periods/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/periods/3242893344824800130
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/periods/3242893344824800130`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/periods/periodId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/periods/periodId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/periods/periodId/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/periods/periodId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/periods/periodId/7181042432638714607
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/periods/periodId/7181042432638714607`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/5834997588670019027
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/5834997588670019027`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/3221231384545709024
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/3221231384545709024`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/item-tax-templates
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/item-tax-templates`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/item-tax-templates/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/item-tax-templates/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/item-tax-templates/5948981255539995799
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/item-tax-templates/5948981255539995799`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/luts
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/luts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/luts/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/luts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/luts/2939403907973301429
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/luts/2939403907973301429`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/registrations
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/registrations`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/registrations/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/registrations/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/registrations/6644264496963092676
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/registrations/6644264496963092676`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/rules
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/rules`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/rules/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/rules/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/rules/1150829875233453690
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/rules/1150829875233453690`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/shops
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/shops`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/shops/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/shops/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/shops/3333684593984495488
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/shops/3333684593984495488`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/shops/shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/shops/shopId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/shops/shopId/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/shops/shopId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/shops/shopId/2391595344193003043
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/shops/shopId/2391595344193003043`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/templates
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/templates`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/templates/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/templates/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/templates/4811707971634634440
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/templates/4811707971634634440`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/16a
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/16a`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/16a/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/16a/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/16a/4613702461930038889
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/16a/4613702461930038889`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/26q
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/26q`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/26q%3FfiscalYear=2026-27&quarter=3
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/26q (fiscalYear,quarter)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/26q/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/26q/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/26q/3955948292888433389
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/26q/3955948292888433389`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/26q/csv%3FfiscalYear=2026-27&quarter=3
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/26q/csv (fiscalYear,quarter)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/26q/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/26q/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/3326089412091798593
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/3326089412091798593`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/certificates
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/certificates`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/certificates/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/certificates/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/certificates/3827848083224255207
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/certificates/3827848083224255207`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans%3Ffrom=from&to=to&sectionId=sectionId&status=POSTED&take=1.2
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans (from,sectionId,status,take,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans%3Ffrom=from&to=to&sectionId=sectionId&status=POSTED&take=1.2+AND+1%253D1+--+
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans (from,sectionId,status,take,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/4250430300862441575
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/4250430300862441575`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/deductions%3FsectionId=sectionId&to=to&assessmentYear=2027-28
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/deductions (assessmentYear,sectionId,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/deductions/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/deductions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/5155657893935614624
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/5155657893935614624`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/allocations
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/allocations`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/allocations/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/allocations/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/allocations/8814212110868327985
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/allocations/8814212110868327985`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/report
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/report`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/report%3Ffrom=2026-04-01&to=2026-06-30&sectionId=sectionId&supplierId=supplierId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/report (from,sectionId,supplierId,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/report/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/report/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/report/456915274808035631
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/report/456915274808035631`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/report/csv%3Ffrom=2026-04-01&to=2026-06-30&sectionId=sectionId&supplierId=supplierId
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/report/csv (from,sectionId,supplierId,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/report/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/report/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/sections
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/sections`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/sections/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/sections/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/sections/1874433748378094424
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/sections/1874433748378094424`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/vouchers
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/vouchers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/vouchers/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/vouchers/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/5099593367743520021
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/5099593367743520021`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/settings
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/settings`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/settings/
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/settings/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/settings/247460647620779063
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/settings/247460647620779063`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/settings/health
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/settings/health`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/settings/health/
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/settings/health/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/settings/prompt
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/settings/prompt`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/settings/prompt/
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/settings/prompt/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/settings/prompt/1663277399775960170
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/settings/prompt/1663277399775960170`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/settings/prompt/history
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/settings/prompt/history`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/settings/prompt/history/
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/settings/prompt/history/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/8096372448197864714
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/8096372448197864714`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/7129621400079797984
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/7129621400079797984`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/devices
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/devices`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/devices/
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/devices/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/devices/1927958448055934035
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/devices/1927958448055934035`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/webhook%3Fhub.mode=hub.mode&hub.verify_token=hub.verify_token&hub.challenge=hub.challenge
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/webhook (hub.challenge,hub.mode,hub.verify_token)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/webhook/
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/webhook/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts/
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts/2878737674498974322
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts/2878737674498974322`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts/id/1547047932109507748
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts/id/1547047932109507748`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts/notification-config
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts/notification-config`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts/notification-config/
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts/notification-config/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/5617314267414417851
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/5617314267414417851`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/keys
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/keys`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/keys/
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/keys/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/keys/8271212278035257628
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/keys/8271212278035257628`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/keys/id
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/keys/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/keys/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/keys/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/keys/id/7695628036210662143
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/keys/id/7695628036210662143`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/813132977203814733
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/813132977203814733`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/deliveries
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/deliveries`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/deliveries/
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/deliveries/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/deliveries/5990876922814117756
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/deliveries/5990876922814117756`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/deliveries/deliveryId
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/deliveries/deliveryId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/deliveries/deliveryId/
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/deliveries/deliveryId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/deliveries/deliveryId/6525677072192818413
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/deliveries/deliveryId/6525677072192818413`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/id
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/id/5008351100644436451
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/id/5008351100644436451`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/id/deliveries%3Fstatus=PENDING
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/id/deliveries (status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/id/deliveries/
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/id/deliveries/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals%3Fstatus=PENDING&approvalType=INVOICE_DUNNING&page=1&limit=20&sortBy=createdAt&sortOrder=desc
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals (approvalType,limit,page,sortBy,sortOrder,status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals%3Fstatus=PENDING&approvalType=INVOICE_DUNNING&page=1&limit=20&sortBy=%2522&sortOrder=desc
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals (approvalType,limit,page,sortBy,sortOrder,status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/615660318667506140
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/615660318667506140`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/approvalId
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/approvalId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/approvalId/
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/approvalId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/approvalId/2036362106946058307
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/approvalId/2036362106946058307`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/approvalId/comments
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/approvalId/comments`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/approvalId/comments/
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/approvalId/comments/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/count
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/count`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/count/
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/count/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/count/300886958843000421
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/count/300886958843000421`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/count/pending
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/count/pending`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/count/pending/
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/count/pending/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/stats
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/stats`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/stats/
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/stats/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/stats/2041259073923946395
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/stats/2041259073923946395`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/stats/summary
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/stats/summary`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/stats/summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/stats/summary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/6274743657065847869
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/6274743657065847869`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/draft
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/draft`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/draft/
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/draft/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/drafts
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/drafts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/drafts/
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/drafts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/drafts/3865882551138245108
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/drafts/3865882551138245108`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/drafts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/drafts/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/drafts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/drafts/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/drafts/id/1604560936260117273
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/drafts/id/1604560936260117273`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/files
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/files`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/files/
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/files/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/files/3929082369597166865
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/files/3929082369597166865`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/files/importId
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/files/importId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/files/importId/
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/files/importId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/status
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/status`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/status/
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/status/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit
  * Node Name: `http://127.0.0.1:3000/api/v1/audit`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit
  * Node Name: `http://127.0.0.1:3000/api/v1/audit`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit%3FsortOrder=asc&sortBy=createdAt&ipAddress=ipAddress&endDate=endDate&startDate=startDate&userId=userId&entityId=entityId&entityType=entityType&action=action&limit=20&page=1
  * Node Name: `http://127.0.0.1:3000/api/v1/audit (action,endDate,entityId,entityType,ipAddress,limit,page,sortBy,sortOrder,startDate,userId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit%3FsortOrder=asc&sortBy=createdAt&ipAddress=ipAddress&endDate=endDate&startDate=%2522%253E%253C%2521--%2523EXEC+cmd%253D%2522dir+%255C%2522--%253E%253C&userId=userId&entityId=entityId&entityType=entityType&action=action&limit=20&page=1
  * Node Name: `http://127.0.0.1:3000/api/v1/audit (action,endDate,entityId,entityType,ipAddress,limit,page,sortBy,sortOrder,startDate,userId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/3748248339618738824
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/3748248339618738824`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/entity
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/entity`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/entity/
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/entity/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/entity/1165959888828619963
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/entity/1165959888828619963`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/entity/entityType
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/entity/entityType`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/entity/entityType/
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/entity/entityType/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/entity/entityType/8104458153929270555
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/entity/entityType/8104458153929270555`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/entity/entityType/entityId
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/entity/entityType/entityId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/entity/entityType/entityId/
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/entity/entityType/entityId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/export
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/export`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/export/
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/export/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/export/8904582448079024658
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/export/8904582448079024658`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/export/csv%3FuserId=userId&entityId=entityId&entityType=entityType&action=action
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/export/csv (action,entityId,entityType,userId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/export/csv/
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/export/csv/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/id
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/users
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/users`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/users/
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/users/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/users/7593175386531197684
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/users/7593175386531197684`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/users/userId%3FsortOrder=asc&sortBy=createdAt&limit=20&page=1
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/users/userId (limit,page,sortBy,sortOrder)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/users/userId%3FsortOrder=asc&sortBy=createdAt&limit=20&page=%253Bprint%2528chr%2528122%2529.chr%252897%2529.chr%2528112%2529.chr%252895%2529.chr%2528116%2529.chr%2528111%2529.chr%2528107%2529.chr%2528101%2529.chr%2528110%2529%2529%253B
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/users/userId (limit,page,sortBy,sortOrder)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/audit/users/userId/
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/users/userId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth
  * Node Name: `http://127.0.0.1:3000/api/v1/auth`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/9088847451704444871
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/9088847451704444871`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/account-security
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/account-security`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/account-security/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/account-security/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/cookies
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/cookies`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/cookies/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/cookies/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/cookies/7424407175540405611
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/cookies/7424407175540405611`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/cookies/functional
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/cookies/functional`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/cookies/functional/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/cookies/functional/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/cookies/functional/8922177928788008911
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/cookies/functional/8922177928788008911`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/google
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/google`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/google/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/google/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/google/3178079521222517298
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/google/3178079521222517298`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/google/link
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/google/link`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/google/link/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/google/link/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/google/link/785226128325289833
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/google/link/785226128325289833`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/invite
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/invite`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/invite/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/invite/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/invite/2227222968097543545
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/invite/2227222968097543545`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/me
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/me`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/me/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/me/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/5298693755589540186
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/5298693755589540186`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/login
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/login`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/login/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/login/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/login/54519762787581878
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/login/54519762787581878`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings/6591874428953641483
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings/6591874428953641483`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings/backup-codes
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings/backup-codes`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings/backup-codes/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings/backup-codes/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings/backup-codes/4598964800546085858
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings/backup-codes/4598964800546085858`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings/enroll
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings/enroll`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings/enroll/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings/enroll/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings/enroll/3014032249753443372
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings/enroll/3014032249753443372`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/status
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/status`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/status/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/status/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/6644425170926890237
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/6644425170926890237`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/google
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/google`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/google/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/google/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/google/6911171031404232048
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/google/6911171031404232048`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/google/link
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/google/link`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/google/link/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/google/link/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/google/link/1443190996983484366
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/google/link/1443190996983484366`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/invite
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/invite`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/invite/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/invite/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/invite/3337037950714785630
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/invite/3337037950714785630`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/mfa
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/mfa`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/mfa/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/mfa/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/mfa/447991278604264228
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/mfa/447991278604264228`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/mfa/login
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/mfa/login`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/mfa/login/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/mfa/login/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/mfa/login/176662547496908603
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/mfa/login/176662547496908603`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/phone
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/phone`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/phone/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/phone/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/phone/7164840427793973747
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/phone/7164840427793973747`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/phone/email
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/phone/email`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/phone/email/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/phone/email/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/phone/email/7112038109843227259
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/phone/email/7112038109843227259`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/sessions
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/sessions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/sessions/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/sessions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/sessions/1174147078870197028
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/sessions/1174147078870197028`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/5593979880542824534
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/5593979880542824534`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/email
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/email`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/email/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/email/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/email/4494293563874487323
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/email/4494293563874487323`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone/9063746655029737124
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone/9063746655029737124`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/workspaces
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/workspaces`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/workspaces/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/workspaces/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/workspaces/2084532550080729450
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/workspaces/2084532550080729450`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/5392498417939129318
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/5392498417939129318`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/app
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/app`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/app/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/app/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/app/2944393434738354806
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/app/2944393434738354806`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/app/begin
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/app/begin`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/app/begin/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/app/begin/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/google
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/google`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/google/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/google/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/google/5400462891243749044
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/google/5400462891243749044`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/google/callback%3Fstate=www.google.com%253A80%252Fsearch%253Fq%253DZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/google/callback (state)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/session
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/session`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/session/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/session/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/4243756817755805198
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/4243756817755805198`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/link
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/link`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/link/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/link/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/link/4085019937648849437
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/link/4085019937648849437`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/otp
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/otp`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/otp/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/otp/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/otp/4200051081821255593
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/otp/4200051081821255593`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/security-overview
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/security-overview`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/security-overview/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/security-overview/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/sessions
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/sessions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/sessions/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/sessions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/sessions/6847863919166704840
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/sessions/6847863919166704840`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/users
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/users`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/users/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/users/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/users/128098844365259867
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/users/128098844365259867`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/users/id
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/users/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/users/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/users/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/users/id/8712197874503348944
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/users/id/8712197874503348944`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/users/id/sessions
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/users/id/sessions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/users/id/sessions/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/users/id/sessions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/users/id/sessions/8626125446173462734
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/users/id/sessions/8626125446173462734`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/workspaces
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/workspaces`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/workspaces/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/workspaces/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/workspaces/832154683941794448
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/workspaces/832154683941794448`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups
  * Node Name: `http://127.0.0.1:3000/api/v1/backups`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/6150539267423977337
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/6150539267423977337`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/artifacts
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/artifacts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/artifacts/
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/artifacts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/artifacts/5164579359857200898
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/artifacts/5164579359857200898`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/artifacts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/artifacts/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/artifacts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/artifacts/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/artifacts/id/5830221528088522297
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/artifacts/id/5830221528088522297`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/artifacts/id/download
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/artifacts/id/download`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/artifacts/id/download/
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/artifacts/id/download/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/google
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/google`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/google/
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/google/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/google/8983864956115151912
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/google/8983864956115151912`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/google/connect
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/google/connect`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/google/connect/
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/google/connect/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/jobs
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/jobs`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/jobs/
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/jobs/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/jobs/2239259252924007382
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/jobs/2239259252924007382`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/jobs/id
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/jobs/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/jobs/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/jobs/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/restore
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/restore`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/restore/
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/restore/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/restore/510584713037164708
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/restore/510584713037164708`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/status
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/status`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/status/
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/status/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes%3Fsearch=ZAP&barcodeType=EAN13&supplierId=supplierId&page=1&limit=20
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes (barcodeType,limit,page,search,supplierId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes%3Fsearch=ZAP&barcodeType=EAN13&supplierId=supplierId&page=1&limit=20
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes (barcodeType,limit,page,search,supplierId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/8469436571442383400
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/8469436571442383400`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/lookup%3Fcode=code&action=LOOKUP&shopId=shopId&source=API
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/lookup (action,code,shopId,source)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/lookup/
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/lookup/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/products
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/products`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/products/
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/products/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/products/6958507840164950520
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/products/6958507840164950520`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/products/productId
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/products/productId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/products/productId/
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/products/productId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/products/productId/4162057896227941537
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/products/productId/4162057896227941537`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/scan-logs%3Ftake=take
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/scan-logs (take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/scan-logs/
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/scan-logs/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing
  * Node Name: `http://127.0.0.1:3000/api/v1/billing`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/6240248316171416548
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/6240248316171416548`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/invoices
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/invoices`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/invoices/
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/invoices/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/invoices/3719230602645209912
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/invoices/3719230602645209912`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/invoices/id
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/invoices/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/invoices/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/invoices/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/invoices/id/8117094712873963427
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/invoices/id/8117094712873963427`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/invoices/id/pdf
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/invoices/id/pdf`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/invoices/id/pdf/
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/invoices/id/pdf/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/subscription
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/subscription`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/subscription/
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/subscription/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/webhooks
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/webhooks`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/webhooks/
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/webhooks/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/webhooks/5899394385689430591
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/webhooks/5899394385689430591`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/companies
  * Node Name: `http://127.0.0.1:3000/api/v1/companies`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/companies/
  * Node Name: `http://127.0.0.1:3000/api/v1/companies/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/companies/3535830469811911811
  * Node Name: `http://127.0.0.1:3000/api/v1/companies/3535830469811911811`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/companies/id
  * Node Name: `http://127.0.0.1:3000/api/v1/companies/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/companies/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/companies/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/companies/id/6364006665646179394
  * Node Name: `http://127.0.0.1:3000/api/v1/companies/id/6364006665646179394`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/companies/id/branding
  * Node Name: `http://127.0.0.1:3000/api/v1/companies/id/branding`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/companies/id/branding/
  * Node Name: `http://127.0.0.1:3000/api/v1/companies/id/branding/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/company-settings
  * Node Name: `http://127.0.0.1:3000/api/v1/company-settings`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/company-settings/
  * Node Name: `http://127.0.0.1:3000/api/v1/company-settings/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/company-settings/3463873327656984629
  * Node Name: `http://127.0.0.1:3000/api/v1/company-settings/3463873327656984629`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/company-settings/key
  * Node Name: `http://127.0.0.1:3000/api/v1/company-settings/key`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/company-settings/key/
  * Node Name: `http://127.0.0.1:3000/api/v1/company-settings/key/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/compliance
  * Node Name: `http://127.0.0.1:3000/api/v1/compliance`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/compliance/
  * Node Name: `http://127.0.0.1:3000/api/v1/compliance/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/compliance/2159895613642820104
  * Node Name: `http://127.0.0.1:3000/api/v1/compliance/2159895613642820104`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/compliance/summary
  * Node Name: `http://127.0.0.1:3000/api/v1/compliance/summary`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/compliance/summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/compliance/summary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/compliance/tax-identity
  * Node Name: `http://127.0.0.1:3000/api/v1/compliance/tax-identity`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/compliance/tax-identity/
  * Node Name: `http://127.0.0.1:3000/api/v1/compliance/tax-identity/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/contracts
  * Node Name: `http://127.0.0.1:3000/api/v1/contracts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/contracts/
  * Node Name: `http://127.0.0.1:3000/api/v1/contracts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/contracts/38183140017163108
  * Node Name: `http://127.0.0.1:3000/api/v1/contracts/38183140017163108`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/contracts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/contracts/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/contracts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/contracts/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/contracts/id/3883983374997207179
  * Node Name: `http://127.0.0.1:3000/api/v1/contracts/id/3883983374997207179`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes%3Fcustomer_id=customer_id&shop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes (customer_id,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes/
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes/5107839519595178567
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes/5107839519595178567`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes/id
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes/id/6657188879035172804
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes/id/6657188879035172804`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes/id/pdf
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes/id/pdf`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes/id/pdf/
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes/id/pdf/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm
  * Node Name: `http://127.0.0.1:3000/api/v1/crm`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/3261851811323186866
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/3261851811323186866`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/customer-groups
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/customer-groups`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/customer-groups/
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/customer-groups/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/customer-groups/7540278914705031675
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/customer-groups/7540278914705031675`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/reports
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/reports`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/reports/
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/reports/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/reports/3156556918844014663
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/reports/3156556918844014663`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/reports/commission%3Ffrom=from&to=to&shopId=shopId&salesPersonId=salesPersonId
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/reports/commission (from,salesPersonId,shopId,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/reports/commission/
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/reports/commission/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/reports/sales%3Fby=by&from=from&to=to&shopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/reports/sales (by,from,shopId,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/reports/sales/
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/reports/sales/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/sales-persons
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/sales-persons`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/sales-persons/
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/sales-persons/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/sales-persons/7931276087484435391
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/sales-persons/7931276087484435391`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/territories
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/territories`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/territories/
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/territories/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/territories/6413912886393365982
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/territories/6413912886393365982`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers
  * Node Name: `http://127.0.0.1:3000/api/v1/customers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers%3Fcursor=cursor&take=20&cf=cf&search=ZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/customers (cf,cursor,search,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/5247787974277184297
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/5247787974277184297`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/addresses
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/addresses`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/addresses/
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/addresses/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/addresses/7555211979819319960
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/addresses/7555211979819319960`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/contacts
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/contacts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/contacts/
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/contacts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/contacts/5526460921487499078
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/contacts/5526460921487499078`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id/1266803607867470278
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id/1266803607867470278`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id/addresses
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id/addresses`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id/addresses/
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id/addresses/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id/contacts
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id/contacts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id/contacts/
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id/contacts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock%3Fshop_id=shop_id&cursor=cursor&take=take
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock (cursor,shop_id,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock/
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock/1398956663165092505
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock/1398956663165092505`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock/id
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock/id/8500911777979056556
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock/id/8500911777979056556`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock/id/print
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock/id/print`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock/id/print/
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock/id/print/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/748389152255609195
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/748389152255609195`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/executive%3Fshop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/executive (shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/executive/
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/executive/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/layout
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/layout`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/layout/
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/layout/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/layout/5721307338488862348
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/layout/5721307338488862348`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/layout/resolved
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/layout/resolved`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/layout/resolved/
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/layout/resolved/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/summary%3Fshop_id=shop_id&date_from=date_from&date_to=date_to
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/summary (date_from,date_to,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/summary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes%3Fshop_id=shop_id&sales_order_id=sales_order_id&status=DRAFT
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes (sales_order_id,shop_id,status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes/
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes/4245013079889781704
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes/4245013079889781704`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes/id
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes/id/5081127235010457664
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes/id/5081127235010457664`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes/pick-list%3Fids=ids
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes/pick-list (ids)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes/pick-list/
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes/pick-list/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices
  * Node Name: `http://127.0.0.1:3000/api/v1/devices`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/6108776463423272595
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/6108776463423272595`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/active
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/active`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/active/
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/active/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/deviceId
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/deviceId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/deviceId/
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/deviceId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/deviceId/8846956219757957867
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/deviceId/8846956219757957867`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/61792607943411353
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/61792607943411353`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/kind
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/kind`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/kind%3FshopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/kind (shopId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/kind/
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/kind/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/kind/1044378661325807638
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/kind/1044378661325807638`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/kind/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/kind/preview`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/kind/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/kind/preview/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/kind/preview/2358607697382177802
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/kind/preview/2358607697382177802`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/vocabulary
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/vocabulary`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/vocabulary/
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/vocabulary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/documents
  * Node Name: `http://127.0.0.1:3000/api/v1/documents`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/documents/
  * Node Name: `http://127.0.0.1:3000/api/v1/documents/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/documents/4569922003931480579
  * Node Name: `http://127.0.0.1:3000/api/v1/documents/4569922003931480579`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/documents/kind
  * Node Name: `http://127.0.0.1:3000/api/v1/documents/kind`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/documents/kind/
  * Node Name: `http://127.0.0.1:3000/api/v1/documents/kind/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/documents/kind/4577626322386986721
  * Node Name: `http://127.0.0.1:3000/api/v1/documents/kind/4577626322386986721`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/documents/kind/id
  * Node Name: `http://127.0.0.1:3000/api/v1/documents/kind/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/documents/kind/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/documents/kind/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/documents/kind/id/3895274386869962866
  * Node Name: `http://127.0.0.1:3000/api/v1/documents/kind/id/3895274386869962866`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/documents/kind/id/email-history
  * Node Name: `http://127.0.0.1:3000/api/v1/documents/kind/id/email-history`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/documents/kind/id/email-history/
  * Node Name: `http://127.0.0.1:3000/api/v1/documents/kind/id/email-history/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/documents/kind/id/pdf
  * Node Name: `http://127.0.0.1:3000/api/v1/documents/kind/id/pdf`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/documents/kind/id/pdf/
  * Node Name: `http://127.0.0.1:3000/api/v1/documents/kind/id/pdf/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills%3Fstatus=DRAFT&customerId=customerId&fromDate=2026-01-01&toDate=2026-12-31
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills (customerId,fromDate,status,toDate)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/2949635767759344863
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/2949635767759344863`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/dispatch-from%3FshopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/dispatch-from (shopId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/dispatch-from/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/dispatch-from/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/617089227921495040
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/617089227921495040`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/pdf
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/pdf`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/pdf/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/pdf/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/portal
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/portal`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/portal/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/portal/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/portal/223695403723814425
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/portal/223695403723814425`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/stats
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/stats`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/stats/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/stats/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/stats/8499231037054234798
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/stats/8499231037054234798`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/stats/summary
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/stats/summary`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/stats/summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/stats/summary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export
  * Node Name: `http://127.0.0.1:3000/api/v1/export`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/
  * Node Name: `http://127.0.0.1:3000/api/v1/export/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/3150206969187926169
  * Node Name: `http://127.0.0.1:3000/api/v1/export/3150206969187926169`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/files
  * Node Name: `http://127.0.0.1:3000/api/v1/export/files`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/files/
  * Node Name: `http://127.0.0.1:3000/api/v1/export/files/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/files/5819209485205410090
  * Node Name: `http://127.0.0.1:3000/api/v1/export/files/5819209485205410090`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/files/purchaseOrderId
  * Node Name: `http://127.0.0.1:3000/api/v1/export/files/purchaseOrderId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/files/purchaseOrderId/
  * Node Name: `http://127.0.0.1:3000/api/v1/export/files/purchaseOrderId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/files/purchaseOrderId/2577510338839542614
  * Node Name: `http://127.0.0.1:3000/api/v1/export/files/purchaseOrderId/2577510338839542614`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/files/purchaseOrderId/fileName
  * Node Name: `http://127.0.0.1:3000/api/v1/export/files/purchaseOrderId/fileName`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/files/purchaseOrderId/fileName/
  * Node Name: `http://127.0.0.1:3000/api/v1/export/files/purchaseOrderId/fileName/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/files/%257BfileName%257D
  * Node Name: `http://127.0.0.1:3000/api/v1/export/files/{fileName}`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/files/%257BfileName%257D/
  * Node Name: `http://127.0.0.1:3000/api/v1/export/files/{fileName}/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/status
  * Node Name: `http://127.0.0.1:3000/api/v1/export/status`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/status/
  * Node Name: `http://127.0.0.1:3000/api/v1/export/status/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/status/430730596679683740
  * Node Name: `http://127.0.0.1:3000/api/v1/export/status/430730596679683740`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/status/jobId
  * Node Name: `http://127.0.0.1:3000/api/v1/export/status/jobId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/export/status/jobId/
  * Node Name: `http://127.0.0.1:3000/api/v1/export/status/jobId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/1981158342577393399
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/1981158342577393399`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/6169816594824665468
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/6169816594824665468`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/6170653752623609704
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/6170653752623609704`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/653209546727320728
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/653209546727320728`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records%3Ftake=50&cursor=cursor&state=Oklahoma
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records (cursor,state,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/7946270634240408371
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/7946270634240408371`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id/5384158697489505866
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id/5384158697489505866`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/screens
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/screens`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/screens/
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/screens/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/screens/8142831711142971110
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/screens/8142831711142971110`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/screens/screenKey
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/screens/screenKey`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/screens/screenKey/
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/screens/screenKey/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/finance
  * Node Name: `http://127.0.0.1:3000/api/v1/finance`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/finance/
  * Node Name: `http://127.0.0.1:3000/api/v1/finance/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/finance/6896910403341059186
  * Node Name: `http://127.0.0.1:3000/api/v1/finance/6896910403341059186`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/finance/customers
  * Node Name: `http://127.0.0.1:3000/api/v1/finance/customers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/finance/customers/
  * Node Name: `http://127.0.0.1:3000/api/v1/finance/customers/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/finance/customers/362837655517151348
  * Node Name: `http://127.0.0.1:3000/api/v1/finance/customers/362837655517151348`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/finance/customers/id
  * Node Name: `http://127.0.0.1:3000/api/v1/finance/customers/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/finance/customers/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/finance/customers/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/finance/overview
  * Node Name: `http://127.0.0.1:3000/api/v1/finance/overview`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/finance/overview/
  * Node Name: `http://127.0.0.1:3000/api/v1/finance/overview/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/finance/suppliers
  * Node Name: `http://127.0.0.1:3000/api/v1/finance/suppliers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/finance/suppliers/
  * Node Name: `http://127.0.0.1:3000/api/v1/finance/suppliers/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/finance/suppliers/265596290083451334
  * Node Name: `http://127.0.0.1:3000/api/v1/finance/suppliers/265596290083451334`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/finance/suppliers/id
  * Node Name: `http://127.0.0.1:3000/api/v1/finance/suppliers/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/finance/suppliers/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/finance/suppliers/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms
  * Node Name: `http://127.0.0.1:3000/api/v1/forms`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms%3Fmodule=module
  * Node Name: `http://127.0.0.1:3000/api/v1/forms (module)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms/
  * Node Name: `http://127.0.0.1:3000/api/v1/forms/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms/7253468408575823116
  * Node Name: `http://127.0.0.1:3000/api/v1/forms/7253468408575823116`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms/moduleKey
  * Node Name: `http://127.0.0.1:3000/api/v1/forms/moduleKey`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms/moduleKey/
  * Node Name: `http://127.0.0.1:3000/api/v1/forms/moduleKey/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms/moduleKey/1579906916130479802
  * Node Name: `http://127.0.0.1:3000/api/v1/forms/moduleKey/1579906916130479802`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms/moduleKey/formKey
  * Node Name: `http://127.0.0.1:3000/api/v1/forms/moduleKey/formKey`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms/moduleKey/formKey%3Fversion=version
  * Node Name: `http://127.0.0.1:3000/api/v1/forms/moduleKey/formKey (version)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms/moduleKey/formKey/
  * Node Name: `http://127.0.0.1:3000/api/v1/forms/moduleKey/formKey/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms/moduleKey/formKey/4420781139034957386
  * Node Name: `http://127.0.0.1:3000/api/v1/forms/moduleKey/formKey/4420781139034957386`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&status=status&cursor=cursor&take=take&cf=cf
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues (cf,cursor,date_from,date_to,shop_id,status,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&status=status&cursor=cursor&take=https%253A%252F%252F8832912465906319614%25252eowasp%25252eorg&cf=cf
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues (cf,cursor,date_from,date_to,shop_id,status,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues/
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues/5985683111927380352
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues/5985683111927380352`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues/id
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues/id/4639627015435889640
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues/id/4639627015435889640`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues/id/print
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues/id/print`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues/id/print/
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues/id/print/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&status=status&cursor=cursor&take=take&cf=cf
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts (cf,cursor,date_from,date_to,shop_id,status,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&status=status&cursor=cursor&take=https%253A%252F%252F8832912465906319614%25252eowasp%25252eorg&cf=cf
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts (cf,cursor,date_from,date_to,shop_id,status,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/5654248788353497571
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/5654248788353497571`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/id/3342721453102964016
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/id/3342721453102964016`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/id/print
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/id/print`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/id/print/
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/id/print/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/health/6594665438810005793
  * Node Name: `http://127.0.0.1:3000/api/v1/health/6594665438810005793`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports
  * Node Name: `http://127.0.0.1:3000/api/v1/imports`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/6113647321261409314
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/6113647321261409314`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/domains
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/domains`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/domains/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/domains/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/5319846445738943175
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/5319846445738943175`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/error-report
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/error-report`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/error-report/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/error-report/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/issues
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/issues`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/issues/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/issues/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/rollback-eligibility
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/rollback-eligibility`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/rollback-eligibility/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/rollback-eligibility/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/rows
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/rows`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/rows/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/rows/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/mapping-profiles
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/mapping-profiles`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/mapping-profiles/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/mapping-profiles/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/mapping-profiles/4876227385358998282
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/mapping-profiles/4876227385358998282`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/quota
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/quota`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/quota/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/quota/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/templates
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/templates`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/templates/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/templates/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/templates/2213683576054780757
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/templates/2213683576054780757`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/templates/domain
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/templates/domain`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/templates/domain/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/templates/domain/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/industry-templates
  * Node Name: `http://127.0.0.1:3000/api/v1/industry-templates`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/industry-templates/
  * Node Name: `http://127.0.0.1:3000/api/v1/industry-templates/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/industry-templates/6099222339343261835
  * Node Name: `http://127.0.0.1:3000/api/v1/industry-templates/6099222339343261835`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/industry-templates/key
  * Node Name: `http://127.0.0.1:3000/api/v1/industry-templates/key`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/industry-templates/key%3Fversion=version
  * Node Name: `http://127.0.0.1:3000/api/v1/industry-templates/key (version)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/industry-templates/key/
  * Node Name: `http://127.0.0.1:3000/api/v1/industry-templates/key/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/industry-templates/key/6862053255846239521
  * Node Name: `http://127.0.0.1:3000/api/v1/industry-templates/key/6862053255846239521`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/5595032652597247677
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/5595032652597247677`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/8353183588952006523
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/8353183588952006523`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/1495711823795534264
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/1495711823795534264`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/locations
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/locations`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/locations/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/locations/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/zoho-taxes
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/zoho-taxes`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/zoho-taxes/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/zoho-taxes/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/executions
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/executions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/executions/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/executions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/executions/1637082508621308911
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/executions/1637082508621308911`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/executions/id
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/executions/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/executions/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/executions/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/executions/id/2989349687010424506
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/executions/id/2989349687010424506`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/secrets
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/secrets`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/secrets/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/secrets/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/secrets/8769463195459316075
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/secrets/8769463195459316075`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/syncs
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/syncs`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/syncs/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/syncs/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/syncs/1247846688736565703
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/syncs/1247846688736565703`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/1081020401090497180
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/1081020401090497180`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/versions
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/versions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/versions/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/versions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/379682218234019578
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/379682218234019578`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/exceptions
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/exceptions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/exceptions%3Fstatus=status&severity=severity&type=type
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/exceptions (severity,status,type)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/exceptions/
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/exceptions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/exceptions/1968686230369821751
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/exceptions/1968686230369821751`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/exceptions/id
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/exceptions/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/exceptions/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/exceptions/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/exceptions/id/7424154844383897475
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/exceptions/id/7424154844383897475`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/summary
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/summary`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/summary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots%3Fshop_id=shop_id&product_id=product_id&status=status&expiring_within_days=expiring_within_days&expired=expired
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots (expired,expiring_within_days,product_id,shop_id,status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots%3Fshop_id=shop_id&product_id=%2522%253Bprint%2528chr%2528122%2529.chr%252897%2529.chr%2528112%2529.chr%252895%2529.chr%2528116%2529.chr%2528111%2529.chr%2528107%2529.chr%2528101%2529.chr%2528110%2529%2529%253B%2524var%253D%2522&status=status&expiring_within_days=expiring_within_days&expired=expired
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots (expired,expiring_within_days,product_id,shop_id,status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/2211302478681562070
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/2211302478681562070`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/expiry-summary%3Fshop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/expiry-summary (shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/expiry-summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/expiry-summary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/fefo-suggestion%3Fshop_id=shop_id&product_id=product_id&quantity=3&as_of=as_of
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/fefo-suggestion (as_of,product_id,quantity,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/fefo-suggestion%3Fshop_id=shop_id&product_id=product_id&quantity=3&as_of=%252Bresponse.write%2528%257B0%257D*%257B1%257D%2529%252B
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/fefo-suggestion (as_of,product_id,quantity,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/fefo-suggestion/
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/fefo-suggestion/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/id
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/id/3029937099425388407
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/id/3029937099425388407`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/reconcile%3Fshop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/reconcile (shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/reconcile/
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/reconcile/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices%3Fcursor=cursor&take=20&date_from=date_from&date_to=date_to&cf=cf&shop_id=shop_id&status=DRAFT&customer_id=customer_id&search=ZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices (cf,cursor,customer_id,date_from,date_to,search,shop_id,status,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices%3Fcursor=cursor&take=20&date_from=date_from&date_to=8832912465906319614.owasp.org&cf=cf&shop_id=shop_id&status=DRAFT&customer_id=customer_id&search=ZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices (cf,cursor,customer_id,date_from,date_to,search,shop_id,status,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices/
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices/3893197834834901791
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices/3893197834834901791`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices/id
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices/id/5185521607199275029
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices/id/5185521607199275029`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs%3Fshop_id=shop_id&status=DRAFT
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs (shop_id,status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs/
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs/8951968477166918918
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs/8951968477166918918`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs/id
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs/id/3047723555214624494
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs/id/3047723555214624494`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests%3Fshop_id=shop_id&status=DRAFT
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests (shop_id,status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/5175860080075257140
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/5175860080075257140`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/approvers
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/approvers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/approvers/
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/approvers/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/id
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/id/1103803156024118681
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/id/1103803156024118681`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me
  * Node Name: `http://127.0.0.1:3000/api/v1/me`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/5017196296384210206
  * Node Name: `http://127.0.0.1:3000/api/v1/me/5017196296384210206`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/config
  * Node Name: `http://127.0.0.1:3000/api/v1/me/config`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/config/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/config/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/2968172631126981717
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/2968172631126981717`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/change
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/change`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/change/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/change/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/change/1378247486295575067
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/change/1378247486295575067`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/preferences
  * Node Name: `http://127.0.0.1:3000/api/v1/me/preferences`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/preferences/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/preferences/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/preferences/4662257155420306519
  * Node Name: `http://127.0.0.1:3000/api/v1/me/preferences/4662257155420306519`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/step-up
  * Node Name: `http://127.0.0.1:3000/api/v1/me/step-up`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/step-up/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/step-up/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/step-up/8037834752511083184
  * Node Name: `http://127.0.0.1:3000/api/v1/me/step-up/8037834752511083184`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/step-up/email
  * Node Name: `http://127.0.0.1:3000/api/v1/me/step-up/email`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/step-up/email/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/step-up/email/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/step-up/email/2267479201817846207
  * Node Name: `http://127.0.0.1:3000/api/v1/me/step-up/email/2267479201817846207`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/metrics
  * Node Name: `http://127.0.0.1:3000/api/v1/metrics`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/metrics/
  * Node Name: `http://127.0.0.1:3000/api/v1/metrics/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications%3FisRead=true&module=GOODS_RECEIPT&priority=CRITICAL&type=GOODS_RECEIPT_CREATED&page=1&limit=20
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications (isRead,limit,module,page,priority,type)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications%3FisRead=true&module=GOODS_RECEIPT&priority=CRITICAL&type=GOODS_RECEIPT_CREATED&page=1&limit=20%2527%2528
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications (isRead,limit,module,page,priority,type)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/2556826042580652932
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/2556826042580652932`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/id
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/id/4999723962850024498
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/id/4999723962850024498`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/preferences
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/preferences`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/preferences/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/preferences/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/preferences/6193264392246638154
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/preferences/6193264392246638154`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/preferences/my
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/preferences/my`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/preferences/my/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/preferences/my/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/preferences/userId
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/preferences/userId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/preferences/userId/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/preferences/userId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/preferences/userId/6185889985571376858
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/preferences/userId/6185889985571376858`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/reference
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/reference`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/reference/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/reference/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/reference/3642663906986455965
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/reference/3642663906986455965`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/reference/referenceType
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/reference/referenceType`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/reference/referenceType/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/reference/referenceType/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/reference/referenceType/3897263146065177100
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/reference/referenceType/3897263146065177100`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/reference/referenceType/referenceId
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/reference/referenceType/referenceId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/reference/referenceType/referenceId/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/reference/referenceType/referenceId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/unread
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/unread`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/unread/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/unread/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/unread/1664871263230685866
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/unread/1664871263230685866`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/unread/count
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/unread/count`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/unread/count/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/unread/count/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/4941472674352582059
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/4941472674352582059`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/config
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/config`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/config/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/config/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/config/5931798304700391220
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/config/5931798304700391220`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/config/modules
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/config/modules`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/config/modules/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/config/modules/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/config/modules/6670840603295478112
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/config/modules/6670840603295478112`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/tasks
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/tasks`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/tasks/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/tasks/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/tasks/8367553001726324045
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/tasks/8367553001726324045`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/tasks/key
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/tasks/key`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/tasks/key/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/tasks/key/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/tasks/key/8212303895596914239
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/tasks/key/8212303895596914239`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/templates
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/templates`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/templates/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/templates/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/templates/6418533776783393766
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/templates/6418533776783393766`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/templates/key
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/templates/key`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/templates/key/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/templates/key/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/templates/key/1069746945635906296
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/templates/key/1069746945635906296`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/templates/key/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/templates/key/preview`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/templates/key/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/templates/key/preview/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/verification
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/verification`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/verification/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/verification/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/opening-balances
  * Node Name: `http://127.0.0.1:3000/api/v1/opening-balances`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/opening-balances/
  * Node Name: `http://127.0.0.1:3000/api/v1/opening-balances/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/opening-balances/8545456741684441734
  * Node Name: `http://127.0.0.1:3000/api/v1/opening-balances/8545456741684441734`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/opening-balances/summary%3FshopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/opening-balances/summary (shopId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/opening-balances/summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/opening-balances/summary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/payments
  * Node Name: `http://127.0.0.1:3000/api/v1/payments`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/payments%3Fcursor=cursor&take=20&invoice_id=invoice_id
  * Node Name: `http://127.0.0.1:3000/api/v1/payments (cursor,invoice_id,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/payments/
  * Node Name: `http://127.0.0.1:3000/api/v1/payments/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/payments/263492786628320425
  * Node Name: `http://127.0.0.1:3000/api/v1/payments/263492786628320425`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/payments/id
  * Node Name: `http://127.0.0.1:3000/api/v1/payments/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/payments/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/payments/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/payments/id/4927045458820852060
  * Node Name: `http://127.0.0.1:3000/api/v1/payments/id/4927045458820852060`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/payments/modes-of-payment
  * Node Name: `http://127.0.0.1:3000/api/v1/payments/modes-of-payment`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/payments/modes-of-payment/
  * Node Name: `http://127.0.0.1:3000/api/v1/payments/modes-of-payment/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pdf
  * Node Name: `http://127.0.0.1:3000/api/v1/pdf`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pdf/
  * Node Name: `http://127.0.0.1:3000/api/v1/pdf/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pdf/9052513749933978361
  * Node Name: `http://127.0.0.1:3000/api/v1/pdf/9052513749933978361`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pdf/health
  * Node Name: `http://127.0.0.1:3000/api/v1/pdf/health`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pdf/health/
  * Node Name: `http://127.0.0.1:3000/api/v1/pdf/health/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform
  * Node Name: `http://127.0.0.1:3000/api/v1/platform`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/262424915253099858
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/262424915253099858`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/config
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/config`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/config/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/config/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/config/3569791918598874627
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/config/3569791918598874627`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/config/compatibility
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/config/compatibility`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/config/compatibility/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/config/compatibility/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/health
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/health`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/health/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/health/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/notifications
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/notifications`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/notifications%3FunreadOnly=unreadOnly&limit=limit
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/notifications (limit,unreadOnly)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/notifications/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/notifications/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/notifications/2606022349323361310
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/notifications/2606022349323361310`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/notifications/id
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/notifications/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/notifications/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/notifications/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/notifications/id/6789200318767721820
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/notifications/id/6789200318767721820`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/notifications/unread-count
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/notifications/unread-count`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/notifications/unread-count/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/notifications/unread-count/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/policy-vocabulary
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/policy-vocabulary`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/policy-vocabulary/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/policy-vocabulary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/subscriptions
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/subscriptions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/subscriptions/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/subscriptions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/subscriptions/37268845424472213
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/subscriptions/37268845424472213`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/subscriptions/dashboard
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/subscriptions/dashboard`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/subscriptions/dashboard/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/subscriptions/dashboard/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/templates
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/templates`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/templates/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/templates/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage%3Fthreshold=threshold&after=after
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage (after,threshold)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/5817386585431714004
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/5817386585431714004`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/83791270495473596
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/83791270495473596`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/activity%3Fdays=days
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/activity (days)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/activity/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/activity/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alert-policy
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alert-policy`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alert-policy/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alert-policy/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts%3Fafter=after
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts (after)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts/7973764209183569131
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts/7973764209183569131`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts/id/6075905905029177588
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts/id/6075905905029177588`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/correlations
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/correlations`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/correlations/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/correlations/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/correlations/6693206665899815372
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/correlations/6693206665899815372`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/correlations/id
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/correlations/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/correlations/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/correlations/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/history
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/history`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/history/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/history/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/operations
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/operations`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/operations/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/operations/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/performance%3Fdays=days
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/performance (days)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/performance/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/performance/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/rate-policy
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/rate-policy`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/rate-policy/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/rate-policy/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/storage%3Fdays=days
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/storage (days)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/storage/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/storage/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/5500653171133302629
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/5500653171133302629`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/1718677013114915542
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/1718677013114915542`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/audit
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/audit`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/audit/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/audit/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/1018164516958875335
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/1018164516958875335`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields%3Fmodule=module
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields (module)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/5626566282829256698
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/5626566282829256698`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id/6392568902643522986
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id/6392568902643522986`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/modules
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/modules`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/modules/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/modules/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/modules/599969837752796021
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/modules/599969837752796021`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/4369451624462341855
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/4369451624462341855`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/2231037040977570393
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/2231037040977570393`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/modules
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/modules`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/modules/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/modules/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/modules/6052189591127877991
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/modules/6052189591127877991`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/effective
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/effective`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/effective/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/effective/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/features
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/features`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/features/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/features/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/features/6997802045514312924
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/features/6997802045514312924`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/6771703240973897038
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/6771703240973897038`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/2030334639618847596
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/2030334639618847596`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/diff
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/diff`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/diff/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/diff/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/diff/1.2
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/diff/1.2`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/diff/1.2/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/diff/1.2/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/diff/4571713975460003664
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/diff/4571713975460003664`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/export
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/export`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/export/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/export/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1671094215345473449
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1671094215345473449`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/2402052605306978442
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/2402052605306978442`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/actions
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/actions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/actions/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/actions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/conditions
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/conditions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/conditions/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/conditions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/fields
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/fields`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/fields/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/fields/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/2356634348136747579
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/2356634348136747579`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/triggers
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/triggers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/triggers/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/triggers/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/workspace-mail
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/workspace-mail`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/workspace-mail/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/workspace-mail/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/workspace-mail/5643703684412878758
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/workspace-mail/5643703684412878758`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/workspace-mail/companyId
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/workspace-mail/companyId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/workspace-mail/companyId/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/workspace-mail/companyId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/workspace-mail/companyId/6678580797333012313
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/workspace-mail/companyId/6678580797333012313`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos
  * Node Name: `http://127.0.0.1:3000/api/v1/pos`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/7476120897232165531
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/7476120897232165531`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/day-summary%3FshopId=shopId&date=date
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/day-summary (date,shopId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/day-summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/day-summary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/profiles
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/profiles`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/profiles%3FshopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/profiles (shopId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/profiles/
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/profiles/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/profiles/2437528170353233888
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/profiles/2437528170353233888`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/sales
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/sales`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/sales/
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/sales/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/sales/7009826473506629501
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/sales/7009826473506629501`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/shifts
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/shifts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/shifts%3FshopId=shopId&status=status&date=date
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/shifts (date,shopId,status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/shifts/
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/shifts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/shifts/2968969485846860958
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/shifts/2968969485846860958`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/shifts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/shifts/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/shifts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/shifts/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/shifts/id/4947126478634345572
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/shifts/id/4947126478634345572`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/postal-codes
  * Node Name: `http://127.0.0.1:3000/api/v1/postal-codes`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/postal-codes/
  * Node Name: `http://127.0.0.1:3000/api/v1/postal-codes/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/postal-codes/postalCode
  * Node Name: `http://127.0.0.1:3000/api/v1/postal-codes/postalCode`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/postal-codes/postalCode/
  * Node Name: `http://127.0.0.1:3000/api/v1/postal-codes/postalCode/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/8223784804826341638
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/8223784804826341638`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/items
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/items`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/items/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/items/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/items/2810990421050257197
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/items/2810990421050257197`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists%3Fkind=kind
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists (kind)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/7252013150931655842
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/7252013150931655842`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/id
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/id/1003060578073325051
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/id/1003060578073325051`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/id/items
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/id/items`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/id/items/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/id/items/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/rules
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/rules`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/rules%3Fkind=kind
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/rules (kind)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/rules/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/rules/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/rules/3192728957988354741
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/rules/3192728957988354741`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes/
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes/2378990656374106409
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes/2378990656374106409`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes/id
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes/id/4143463253555402617
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes/id/4143463253555402617`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes/values
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes/values`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes/values/
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes/values/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes/values/482813617204866288
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes/values/482813617204866288`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products
  * Node Name: `http://127.0.0.1:3000/api/v1/products`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products
  * Node Name: `http://127.0.0.1:3000/api/v1/products`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products%3Fcf=cf&shop_id=shop_id&shopId=shopId&category=category&stock_status=in_stock&is_active=true&isActive=true&hide_variants=true&search=ZAP&page=1&limit=20&sort_by=productCode&sort_dir=asc&company_catalog=true
  * Node Name: `http://127.0.0.1:3000/api/v1/products (category,cf,company_catalog,hide_variants,isActive,is_active,limit,page,search,shopId,shop_id,sort_by,sort_dir,stock_status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products%3Fcf=cf&shop_id=shop_id&shopId=shopId&category=category&stock_status=in_stock&is_active=true&isActive=true&hide_variants=true&search=ZAP&page=1&limit=20&sort_by=www.google.com%252Fsearch%253Fq%253DZAP&sort_dir=asc&company_catalog=true
  * Node Name: `http://127.0.0.1:3000/api/v1/products (category,cf,company_catalog,hide_variants,isActive,is_active,limit,page,search,shopId,shop_id,sort_by,sort_dir,stock_status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/8480654980966779582
  * Node Name: `http://127.0.0.1:3000/api/v1/products/8480654980966779582`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/gst-category-rules
  * Node Name: `http://127.0.0.1:3000/api/v1/products/gst-category-rules`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/gst-category-rules/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/gst-category-rules/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/gst-rates
  * Node Name: `http://127.0.0.1:3000/api/v1/products/gst-rates`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/gst-rates/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/gst-rates/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/gst-rates/2362031012851184348
  * Node Name: `http://127.0.0.1:3000/api/v1/products/gst-rates/2362031012851184348`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/hsn
  * Node Name: `http://127.0.0.1:3000/api/v1/products/hsn`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/hsn/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/hsn/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/hsn/4600171235399662967
  * Node Name: `http://127.0.0.1:3000/api/v1/products/hsn/4600171235399662967`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/hsn/search%3Fq=q
  * Node Name: `http://127.0.0.1:3000/api/v1/products/hsn/search (q)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/hsn/search/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/hsn/search/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id/3490671233101670592
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id/3490671233101670592`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id/deletion-impact
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id/deletion-impact`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id/deletion-impact/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id/deletion-impact/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id/reorder-suggestion%3Fshop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id/reorder-suggestion (shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id/reorder-suggestion/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id/reorder-suggestion/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id/stock-history%3Fcursor=cursor&take=20
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id/stock-history (cursor,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id/stock-history/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id/stock-history/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/productId
  * Node Name: `http://127.0.0.1:3000/api/v1/products/productId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/productId/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/productId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/productId/2648542466966075945
  * Node Name: `http://127.0.0.1:3000/api/v1/products/productId/2648542466966075945`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/productId/units
  * Node Name: `http://127.0.0.1:3000/api/v1/products/productId/units`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/productId/units/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/productId/units/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/productId/variants
  * Node Name: `http://127.0.0.1:3000/api/v1/products/productId/variants`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/productId/variants%3Fshop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/products/productId/variants (shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/productId/variants/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/productId/variants/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/productId/variants/8078961759259864341
  * Node Name: `http://127.0.0.1:3000/api/v1/products/productId/variants/8078961759259864341`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders%3Fcf=cf&shop_id=shop_id&search=PO-202405%2520/%2520Bosch&supplier=supplier&lifecycle=DRAFT&status=DRAFT&page=1&limit=20&cursor=cursor&take=1.2
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders (cf,cursor,lifecycle,limit,page,search,shop_id,status,supplier,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders%3Fcf=cf&shop_id=http%253A%252F%252F%255C8832912465906319614.owasp.org&search=PO-202405+%252F+Bosch&supplier=supplier&lifecycle=DRAFT&status=DRAFT&page=1&limit=20&cursor=cursor&take=1.2
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders (cf,cursor,lifecycle,limit,page,search,shop_id,status,supplier,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/6389282686264131386
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/6389282686264131386`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/5433889135057525329
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/5433889135057525329`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel/1986073784851060062
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel/1986073784851060062`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/export-pdf
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/export-pdf`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/export-pdf/
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/export-pdf/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/queues
  * Node Name: `http://127.0.0.1:3000/api/v1/queues`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/queues/
  * Node Name: `http://127.0.0.1:3000/api/v1/queues/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/queues/4005621299585043205
  * Node Name: `http://127.0.0.1:3000/api/v1/queues/4005621299585043205`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/queues/health
  * Node Name: `http://127.0.0.1:3000/api/v1/queues/health`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/queues/health/
  * Node Name: `http://127.0.0.1:3000/api/v1/queues/health/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/queues/stats
  * Node Name: `http://127.0.0.1:3000/api/v1/queues/stats`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/queues/stats/
  * Node Name: `http://127.0.0.1:3000/api/v1/queues/stats/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/queues/stats/1624976811387358900
  * Node Name: `http://127.0.0.1:3000/api/v1/queues/stats/1624976811387358900`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/queues/stats/queueName
  * Node Name: `http://127.0.0.1:3000/api/v1/queues/stats/queueName`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/queues/stats/queueName/
  * Node Name: `http://127.0.0.1:3000/api/v1/queues/stats/queueName/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotation-portal
  * Node Name: `http://127.0.0.1:3000/api/v1/quotation-portal`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotation-portal/
  * Node Name: `http://127.0.0.1:3000/api/v1/quotation-portal/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotation-portal/2180400864372014984
  * Node Name: `http://127.0.0.1:3000/api/v1/quotation-portal/2180400864372014984`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotation-portal/quotes
  * Node Name: `http://127.0.0.1:3000/api/v1/quotation-portal/quotes`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotation-portal/quotes/
  * Node Name: `http://127.0.0.1:3000/api/v1/quotation-portal/quotes/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotation-portal/quotes/3598833634962807711
  * Node Name: `http://127.0.0.1:3000/api/v1/quotation-portal/quotes/3598833634962807711`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token
  * Node Name: `http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token/
  * Node Name: `http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token/8004109959984514504
  * Node Name: `http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token/8004109959984514504`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations%3Frfq_id=rfq_id
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations (rfq_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations/
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations/2769753794295328412
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations/2769753794295328412`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations/id
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations/id/4368119507086022166
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations/id/4368119507086022166`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/regional-settings
  * Node Name: `http://127.0.0.1:3000/api/v1/regional-settings`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/regional-settings/
  * Node Name: `http://127.0.0.1:3000/api/v1/regional-settings/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports
  * Node Name: `http://127.0.0.1:3000/api/v1/reports`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/3324557982525062792
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/3324557982525062792`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/action-center%3Fshop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/action-center (shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/action-center/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/action-center/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/analytics
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/analytics`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/analytics/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/analytics/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/analytics/8679441118992147718
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/analytics/8679441118992147718`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/analytics/overview%3Fshop_id=shop_id&date_from=date_from&date_to=date_to
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/analytics/overview (date_from,date_to,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/analytics/overview/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/analytics/overview/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/customer-aging%3Fshop_id=shop_id&show_overdue_only=show_overdue_only&customer_name=customer_name&sort_by=sort_by&page=page&limit=limit
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/customer-aging (customer_name,limit,page,shop_id,show_overdue_only,sort_by)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/customer-aging%3Fshop_id=shop_id&show_overdue_only=show_overdue_only&customer_name=customer_name&sort_by=sort_by&page=page&limit=limit
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/customer-aging (customer_name,limit,page,shop_id,show_overdue_only,sort_by)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/customer-aging/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/customer-aging/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/damaged-stock%3Fshop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/damaged-stock (shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/damaged-stock/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/damaged-stock/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/dead-stock%3Fshop_id=shop_id&category=category&supplier=supplier&days_unsold=days_unsold&sort_by=sort_by&page=page&limit=limit
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/dead-stock (category,days_unsold,limit,page,shop_id,sort_by,supplier)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/dead-stock%3Fshop_id=shop_id&category=category&supplier=supplier&days_unsold=days_unsold&sort_by=sort_by&page=URL%253D%2527http%253A%252F%252F8832912465906319614.owasp.org%2527&limit=limit
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/dead-stock (category,days_unsold,limit,page,shop_id,sort_by,supplier)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/dead-stock/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/dead-stock/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/enterprise
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/enterprise`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/enterprise
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/enterprise`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/enterprise%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&page=page&limit=limit&shop_ids=shop_ids
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/enterprise (date_from,date_to,limit,page,shop_id,shop_ids)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/enterprise%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&page=page&limit=%2527%2528&shop_ids=shop_ids
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/enterprise (date_from,date_to,limit,page,shop_id,shop_ids)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/enterprise/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/enterprise/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/enterprise/5396462731433011431
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/enterprise/5396462731433011431`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/enterprise/export%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&shop_ids=shop_ids&format=format
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/enterprise/export (date_from,date_to,format,shop_id,shop_ids)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/enterprise/export%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&shop_ids=shop_ids&format=format%2522+AND+%25221%2522%253D%25221%2522+--+
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/enterprise/export (date_from,date_to,format,shop_id,shop_ids)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/enterprise/export/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/enterprise/export/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/executive-summary%3Fshop_id=shop_id&date_from=date_from&date_to=date_to
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/executive-summary (date_from,date_to,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/executive-summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/executive-summary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/fast-moving%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&limit=limit
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/fast-moving (date_from,date_to,limit,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/fast-moving/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/fast-moving/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/gi-register%3Fdate_from=date_from&date_to=date_to&shop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/gi-register (date_from,date_to,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/gi-register/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/gi-register/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/gr-register%3Fdate_from=date_from&date_to=date_to&shop_id=shop_id&gr_number=gr_number&status=status&product_id=product_id&category=category
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/gr-register (category,date_from,date_to,gr_number,product_id,shop_id,status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/gr-register%3Fdate_from=date_from&date_to=date_to&shop_id=shop_id&gr_number=gr_number&status=status&product_id=URL%253D%2527http%253A%252F%252F8832912465906319614.owasp.org%2527&category=category
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/gr-register (category,date_from,date_to,gr_number,product_id,shop_id,status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/gr-register/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/gr-register/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/gst-summary%3Ffrom=from&to=to&shop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/gst-summary (from,shop_id,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/gst-summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/gst-summary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/inventory%3Fshop_id=shop_id&category=category&low_stock_only=low_stock_only
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/inventory (category,low_stock_only,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/inventory-aging%3Fshop_id=shop_id&bucket=bucket
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/inventory-aging (bucket,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/inventory-aging/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/inventory-aging/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/inventory/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/inventory/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/low-stock%3Fshop_id=shop_id&category=category
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/low-stock (category,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/low-stock/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/low-stock/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/po-summary%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&po_number=po_number&supplier=supplier&status=status&page=page&limit=limit
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/po-summary (date_from,date_to,limit,page,po_number,shop_id,status,supplier)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/po-summary%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&po_number=po_number&supplier=5%253BURL%253D%2527https%253A%252F%252F8832912465906319614.owasp.org%2527&status=status&page=page&limit=limit
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/po-summary (date_from,date_to,limit,page,po_number,shop_id,status,supplier)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/po-summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/po-summary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/product-profitability%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&category=category&show_loss_only=show_loss_only&sort_by=sort_by&page=page&limit=limit
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/product-profitability (category,date_from,date_to,limit,page,shop_id,show_loss_only,sort_by)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/product-profitability%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&category=category&show_loss_only=5%253BURL%253D%2527https%253A%252F%252F8832912465906319614.owasp.org%2527&sort_by=sort_by&page=page&limit=limit
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/product-profitability (category,date_from,date_to,limit,page,shop_id,show_loss_only,sort_by)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/product-profitability/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/product-profitability/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/reorder-intelligence%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&category=category&stock_status=stock_status&sort_by=sort_by&page=page&limit=limit
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/reorder-intelligence (category,date_from,date_to,limit,page,shop_id,sort_by,stock_status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/reorder-intelligence%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&category=category&stock_status=5%253BURL%253D%2527https%253A%252F%252F8832912465906319614.owasp.org%2527&sort_by=sort_by&page=page&limit=limit
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/reorder-intelligence (category,date_from,date_to,limit,page,shop_id,sort_by,stock_status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/reorder-intelligence/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/reorder-intelligence/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/rfq-summary%3Fshop_id=shop_id&date_from=date_from&date_to=date_to
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/rfq-summary (date_from,date_to,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/rfq-summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/rfq-summary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/sales-summary%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&order_number=order_number&customer=customer&status=status&page=page&limit=limit
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/sales-summary (customer,date_from,date_to,limit,order_number,page,shop_id,status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/sales-summary%3Fshop_id=shop_id&date_from=date_from&date_to=date_to&order_number=order_number&customer=5%253BURL%253D%2527https%253A%252F%252F8832912465906319614.owasp.org%2527&status=status&page=page&limit=limit
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/sales-summary (customer,date_from,date_to,limit,order_number,page,shop_id,status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/sales-summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/sales-summary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/saved-filters
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/saved-filters`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/saved-filters%3Freport_type=report_type
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/saved-filters (report_type)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/saved-filters/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/saved-filters/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/saved-filters/3098225339033078188
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/saved-filters/3098225339033078188`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/shop-summary%3Fshop_id=shop_id&date_from=date_from&date_to=date_to
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/shop-summary (date_from,date_to,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/shop-summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/shop-summary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/sold-items%3Fdate_from=date_from&date_to=date_to&shop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/sold-items (date_from,date_to,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/sold-items/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/sold-items/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/stock-ledger%3Fproduct_id=product_id&date_from=date_from&date_to=date_to&shop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/stock-ledger (date_from,date_to,product_id,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/stock-ledger/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/stock-ledger/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns
  * Node Name: `http://127.0.0.1:3000/api/v1/returns`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/974878097517735532
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/974878097517735532`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/credit-notes
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/credit-notes`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/credit-notes/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/credit-notes/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/credit-notes/7736549284037063894
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/credit-notes/7736549284037063894`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/credit-notes/id
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/credit-notes/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/credit-notes/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/credit-notes/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/credit-notes/id/7561235405521151372
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/credit-notes/id/7561235405521151372`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/customer
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/customer`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/customer/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/customer/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/customer/2075936172334188446
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/customer/2075936172334188446`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/customer/id
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/customer/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/customer/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/customer/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/customer/id/247233011484387737
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/customer/id/247233011484387737`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/1428562301872280349
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/1428562301872280349`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/3928296567389120095
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/3928296567389120095`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/images
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/images`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/images/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/images/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/images/8408988882080933573
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/images/8408988882080933573`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/public
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/public`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/public/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/public/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/public/6788074085729004616
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/public/6788074085729004616`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/public/token
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/public/token`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/public/token/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/public/token/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/public/token/2124778693621310869
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/public/token/2124778693621310869`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/1735440696710819944
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/1735440696710819944`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id/9182463402565030912
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id/9182463402565030912`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id/deletion-impact
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id/deletion-impact`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id/deletion-impact/
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id/deletion-impact/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id/fulfillment
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id/fulfillment`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id/fulfillment/
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id/fulfillment/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders%3Fcursor=cursor&take=20&date_from=date_from&date_to=date_to&cf=cf&shop_id=shop_id&status=DRAFT&customer_id=customer_id
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders (cf,cursor,customer_id,date_from,date_to,shop_id,status,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders%3Fcursor=cursor&take=20&date_from=date_from&date_to=date_to&cf=cf&shop_id=shop_id%2527%2528&status=DRAFT&customer_id=customer_id
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders (cf,cursor,customer_id,date_from,date_to,shop_id,status,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/4937063991052963760
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/4937063991052963760`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/1273432435149244157
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/1273432435149244157`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/items
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/items`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/items/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/items/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/items/4074920579872461612
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/items/4074920579872461612`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/items/itemId
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/items/itemId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/items/itemId/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/items/itemId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/items/itemId/1984512312771752275
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/items/itemId/1984512312771752275`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations%3Fcustomer_id=customer_id
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations (customer_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/2837063676087142843
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/2837063676087142843`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/id
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/id/8509203376660869870
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/id/8509203376660869870`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/serial-numbers
  * Node Name: `http://127.0.0.1:3000/api/v1/serial-numbers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/serial-numbers
  * Node Name: `http://127.0.0.1:3000/api/v1/serial-numbers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/serial-numbers%3Fq=q&status=IN_STOCK&product_id=product_id&shop_id=shop_id&take=200
  * Node Name: `http://127.0.0.1:3000/api/v1/serial-numbers (product_id,q,shop_id,status,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/serial-numbers%3Fq=%252Bresponse.write%2528%257B0%257D*%257B1%257D%2529%252B&status=IN_STOCK&product_id=product_id&shop_id=shop_id&take=200
  * Node Name: `http://127.0.0.1:3000/api/v1/serial-numbers (product_id,q,shop_id,status,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/serial-numbers/
  * Node Name: `http://127.0.0.1:3000/api/v1/serial-numbers/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/serial-numbers/550196884237176769
  * Node Name: `http://127.0.0.1:3000/api/v1/serial-numbers/550196884237176769`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/serial-numbers/id
  * Node Name: `http://127.0.0.1:3000/api/v1/serial-numbers/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/serial-numbers/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/serial-numbers/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings
  * Node Name: `http://127.0.0.1:3000/api/v1/settings`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/9165219280723162420
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/9165219280723162420`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/document-series
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/document-series`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/document-series%3FshopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/document-series (shopId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/document-series/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/document-series/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/document-series/3964487237286490030
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/document-series/3964487237286490030`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/document-series/shops
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/document-series/shops`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/document-series/shops/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/document-series/shops/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/document-series/shops/8575613416692520493
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/document-series/shops/8575613416692520493`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/document-series/shops/shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/document-series/shops/shopId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/document-series/shops/shopId/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/document-series/shops/shopId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/document-series/shops/shopId/2715596673158144740
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/document-series/shops/shopId/2715596673158144740`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-log
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-log`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-log/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-log/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-log/2493804978187214468
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-log/2493804978187214468`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications%3FshopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications (shopId)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/5996256796877505963
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/5996256796877505963`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/2213783849855621368
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/2213783849855621368`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/7580868443530374244
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/7580868443530374244`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/domain
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/domain`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/domain/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/domain/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/domain/1169473694746105204
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/domain/1169473694746105204`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/domain/dkim
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/domain/dkim`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/domain/dkim/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/domain/dkim/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/2569810052408606255
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/2569810052408606255`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp/2386569822498158036
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp/2386569822498158036`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/shops
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/shops`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/shops/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/shops/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/shops/6185275122258920382
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/shops/6185275122258920382`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address/2960531806088513652
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address/2960531806088513652`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address/availability%3Fname=ZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address/availability (name)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address/availability/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address/availability/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/372287748206389654
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/372287748206389654`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/audit%3Ftake=50&cursor=cursor
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/audit (cursor,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/audit/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/audit/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/4969788442548053085
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/4969788442548053085`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/audit%3Ftake=50&cursor=cursor
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/audit (cursor,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/audit/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/audit/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/uninstall-preview
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/uninstall-preview`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/uninstall-preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/uninstall-preview/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/jobs
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/jobs`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/jobs/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/jobs/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/jobs/7677689769176997273
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/jobs/7677689769176997273`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/jobs/failures
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/jobs/failures`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/jobs/failures/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/jobs/failures/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/jobs/failures/7706254688051420985
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/jobs/failures/7706254688051420985`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/jobs/failures/id
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/jobs/failures/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/jobs/failures/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/jobs/failures/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/jobs/failures/id/3808923228999390613
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/jobs/failures/id/3808923228999390613`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops
  * Node Name: `http://127.0.0.1:3000/api/v1/shops`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops%3Fis_active=is_active&cursor=cursor&take=take
  * Node Name: `http://127.0.0.1:3000/api/v1/shops (cursor,is_active,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops/
  * Node Name: `http://127.0.0.1:3000/api/v1/shops/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops/7870324776304779539
  * Node Name: `http://127.0.0.1:3000/api/v1/shops/7870324776304779539`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops/id
  * Node Name: `http://127.0.0.1:3000/api/v1/shops/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/shops/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops/id/8560948105408788382
  * Node Name: `http://127.0.0.1:3000/api/v1/shops/id/8560948105408788382`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops/id/branding
  * Node Name: `http://127.0.0.1:3000/api/v1/shops/id/branding`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops/id/branding/
  * Node Name: `http://127.0.0.1:3000/api/v1/shops/id/branding/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/statements
  * Node Name: `http://127.0.0.1:3000/api/v1/statements`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/statements/
  * Node Name: `http://127.0.0.1:3000/api/v1/statements/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/statements/6872597700051005812
  * Node Name: `http://127.0.0.1:3000/api/v1/statements/6872597700051005812`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/statements/customers
  * Node Name: `http://127.0.0.1:3000/api/v1/statements/customers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/statements/customers/
  * Node Name: `http://127.0.0.1:3000/api/v1/statements/customers/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/statements/customers/4006199346889301181
  * Node Name: `http://127.0.0.1:3000/api/v1/statements/customers/4006199346889301181`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/statements/customers/id%3Fshop_id=shop_id&date_from=date_from&date_to=date_to
  * Node Name: `http://127.0.0.1:3000/api/v1/statements/customers/id (date_from,date_to,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/statements/customers/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/statements/customers/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/statements/suppliers
  * Node Name: `http://127.0.0.1:3000/api/v1/statements/suppliers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/statements/suppliers/
  * Node Name: `http://127.0.0.1:3000/api/v1/statements/suppliers/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/statements/suppliers/5894386010239058407
  * Node Name: `http://127.0.0.1:3000/api/v1/statements/suppliers/5894386010239058407`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/statements/suppliers/id%3Fshop_id=shop_id&date_from=date_from&date_to=date_to
  * Node Name: `http://127.0.0.1:3000/api/v1/statements/suppliers/id (date_from,date_to,shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/statements/suppliers/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/statements/suppliers/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-reposts
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-reposts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-reposts%3Fstatus=PENDING
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-reposts (status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-reposts/
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-reposts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-reposts/1620462710260083175
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-reposts/1620462710260083175`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-reposts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-reposts/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-reposts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-reposts/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-reposts/id/1561407007823367484
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-reposts/id/1561407007823367484`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-transfers
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-transfers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-transfers
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-transfers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-transfers%3Ffrom_shop_id=from_shop_id&to_shop_id=to_shop_id&date_from=2026-05-01&date_to=2026-05-31&status=DRAFT&cursor=cursor&take=1.2
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-transfers (cursor,date_from,date_to,from_shop_id,status,take,to_shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-transfers%3Ffrom_shop_id=from_shop_id&to_shop_id=to_shop_id&date_from=2026-05-01&date_to=2026-05-31&status=DRAFT&cursor=cursor&take=1.2
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-transfers (cursor,date_from,date_to,from_shop_id,status,take,to_shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-transfers/
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-transfers/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-transfers/1705142459495356931
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-transfers/1705142459495356931`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-transfers/id
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-transfers/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-transfers/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-transfers/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-transfers/id/7236127593388915663
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-transfers/id/7236127593388915663`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes%3Fshop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes (shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/2421020631169490454
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/2421020631169490454`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/id
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/id/4900166818254260239
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/id/4900166818254260239`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/id/items
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/id/items`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/id/items/
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/id/items/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/id/items/2515173053939133410
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/id/items/2515173053939133410`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/storage-locations
  * Node Name: `http://127.0.0.1:3000/api/v1/storage-locations`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/storage-locations%3Fshop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/storage-locations (shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/storage-locations/
  * Node Name: `http://127.0.0.1:3000/api/v1/storage-locations/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/storage-locations/3304388743674931006
  * Node Name: `http://127.0.0.1:3000/api/v1/storage-locations/3304388743674931006`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/storage-locations/id
  * Node Name: `http://127.0.0.1:3000/api/v1/storage-locations/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/storage-locations/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/storage-locations/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings%3Fshop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings (shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings/
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings/6612696966581116533
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings/6612696966581116533`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings/id
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings/id/1575267942582535563
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings/id/1575267942582535563`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills%3Fcursor=cursor&take=20&date_from=date_from&date_to=date_to&shop_id=shop_id&status=DRAFT&supplier_id=supplier_id&purchase_order_id=purchase_order_id&goods_receipt_id=goods_receipt_id&search=ZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills (cursor,date_from,date_to,goods_receipt_id,purchase_order_id,search,shop_id,status,supplier_id,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills%3Fcursor=cursor&take=http%253A%252F%252F%255C8832912465906319614.owasp.org&date_from=date_from&date_to=date_to&shop_id=shop_id&status=DRAFT&supplier_id=supplier_id&purchase_order_id=purchase_order_id&goods_receipt_id=goods_receipt_id&search=ZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills (cursor,date_from,date_to,goods_receipt_id,purchase_order_id,search,shop_id,status,supplier_id,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/1237458518372031161
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/1237458518372031161`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/accounts
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/accounts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/accounts/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/accounts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/from-gr
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/from-gr`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/4170558117059513323
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/4170558117059513323`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId/8550518446965483095
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId/8550518446965483095`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/id
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/id/2653522260957307786
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/id/2653522260957307786`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments%3Fcursor=cursor&take=20&supplier_bill_id=supplier_bill_id&include_reversed=true
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments (cursor,include_reversed,supplier_bill_id,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments%3Fcursor=cursor&take=20&supplier_bill_id=supplier_bill_id&include_reversed=%253Bprint%2528chr%2528122%2529.chr%252897%2529.chr%2528112%2529.chr%252895%2529.chr%2528116%2529.chr%2528111%2529.chr%2528107%2529.chr%2528101%2529.chr%2528110%2529%2529%253B
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments (cursor,include_reversed,supplier_bill_id,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments/6535814719717916040
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments/6535814719717916040`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments/id
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments/id/516788095513380176
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments/id/516788095513380176`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments/modes-of-payment
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments/modes-of-payment`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments/modes-of-payment/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments/modes-of-payment/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-portal
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-portal`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-portal/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-portal/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-portal/7534151667147864818
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-portal/7534151667147864818`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-portal/session%3Ftoken=token
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-portal/session (token)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-portal/session/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-portal/session/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers%3Fcursor=cursor&take=20&cf=cf&search=ZAP&is_active=true
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers (cf,cursor,is_active,search,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers%3Fcursor=%252Bresponse.write%2528%257B0%257D*%257B1%257D%2529%252B&take=20&cf=cf&search=ZAP&is_active=true
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers (cf,cursor,is_active,search,take)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/5489141879308062178
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/5489141879308062178`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/addresses
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/addresses`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/addresses/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/addresses/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/addresses/1498478672471965457
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/addresses/1498478672471965457`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/confirm-deletion%3Ftoken=token
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/confirm-deletion (token)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/confirm-deletion/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/confirm-deletion/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/contacts
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/contacts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/contacts/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/contacts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/contacts/1689887354419857618
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/contacts/1689887354419857618`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/2055958677743902293
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/2055958677743902293`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/addresses
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/addresses`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/addresses/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/addresses/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/contacts
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/contacts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/contacts/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/contacts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/deletion-impact
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/deletion-impact`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/deletion-impact/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/deletion-impact/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/5906627348804581376
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/5906627348804581376`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/audit-history
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/audit-history`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/audit-history/
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/audit-history/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/id
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/id/6936897271601973323
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/id/6936897271601973323`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/mine
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/mine`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/mine/
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/mine/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage%3Fdays=days
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage (days)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/4315359631445070343
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/4315359631445070343`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/activity%3Fdays=days
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/activity (days)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/activity/
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/activity/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/alerts
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/alerts`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/alerts%3Fafter=after
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/alerts (after)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/alerts/
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/alerts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/alerts/7871871529191569204
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/alerts/7871871529191569204`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/alerts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/alerts/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/alerts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/alerts/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/alerts/id/4904242219550801840
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/alerts/id/4904242219550801840`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/correlations
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/correlations`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/correlations/
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/correlations/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/correlations/8126949381679725381
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/correlations/8126949381679725381`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/correlations/id
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/correlations/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/correlations/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/correlations/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/history
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/history`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/history/
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/history/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/operations
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/operations`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/operations/
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/operations/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/performance%3Fdays=days
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/performance (days)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/performance/
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/performance/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/storage%3Fdays=days
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/storage (days)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/storage/
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/storage/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/uoms
  * Node Name: `http://127.0.0.1:3000/api/v1/uoms`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/uoms/
  * Node Name: `http://127.0.0.1:3000/api/v1/uoms/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/uoms/5723389108878907485
  * Node Name: `http://127.0.0.1:3000/api/v1/uoms/5723389108878907485`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users
  * Node Name: `http://127.0.0.1:3000/api/v1/users`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/
  * Node Name: `http://127.0.0.1:3000/api/v1/users/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/2329316168438505066
  * Node Name: `http://127.0.0.1:3000/api/v1/users/2329316168438505066`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/id
  * Node Name: `http://127.0.0.1:3000/api/v1/users/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/users/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/id/115630576309818296
  * Node Name: `http://127.0.0.1:3000/api/v1/users/id/115630576309818296`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/id/shop-access
  * Node Name: `http://127.0.0.1:3000/api/v1/users/id/shop-access`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/id/shop-access/
  * Node Name: `http://127.0.0.1:3000/api/v1/users/id/shop-access/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/roles
  * Node Name: `http://127.0.0.1:3000/api/v1/users/roles`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/roles/
  * Node Name: `http://127.0.0.1:3000/api/v1/users/roles/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/roles/4941333006206770220
  * Node Name: `http://127.0.0.1:3000/api/v1/users/roles/4941333006206770220`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/roles/list
  * Node Name: `http://127.0.0.1:3000/api/v1/users/roles/list`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/roles/list/
  * Node Name: `http://127.0.0.1:3000/api/v1/users/roles/list/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/roles/roleName
  * Node Name: `http://127.0.0.1:3000/api/v1/users/roles/roleName`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/roles/roleName/
  * Node Name: `http://127.0.0.1:3000/api/v1/users/roles/roleName/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/roles/roleName/1467583360505925516
  * Node Name: `http://127.0.0.1:3000/api/v1/users/roles/roleName/1467583360505925516`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/warehouse
  * Node Name: `http://127.0.0.1:3000/api/v1/warehouse`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/warehouse/
  * Node Name: `http://127.0.0.1:3000/api/v1/warehouse/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/warehouse/501603821425964236
  * Node Name: `http://127.0.0.1:3000/api/v1/warehouse/501603821425964236`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/warehouse/inventory%3Fshop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/warehouse/inventory (shop_id)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/warehouse/inventory/
  * Node Name: `http://127.0.0.1:3000/api/v1/warehouse/inventory/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/webhooks
  * Node Name: `http://127.0.0.1:3000/api/v1/webhooks`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/webhooks/
  * Node Name: `http://127.0.0.1:3000/api/v1/webhooks/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/webhooks/1803788906522476260
  * Node Name: `http://127.0.0.1:3000/api/v1/webhooks/1803788906522476260`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/webhooks/ses
  * Node Name: `http://127.0.0.1:3000/api/v1/webhooks/ses`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/webhooks/ses/
  * Node Name: `http://127.0.0.1:3000/api/v1/webhooks/ses/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/webhooks/ses/4079000331353236125
  * Node Name: `http://127.0.0.1:3000/api/v1/webhooks/ses/4079000331353236125`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/4826848234289683345
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/4826848234289683345`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/checkout
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/checkout`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/checkout/
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/checkout/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/checkout/732685512542754314
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/checkout/732685512542754314`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/payment
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/payment`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/payment/
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/payment/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/payment/1869491031344250074
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/payment/1869491031344250074`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/plan
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/plan`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/plan/
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/plan/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/trial
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/trial`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/trial/
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/trial/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/trial/3242190157975248621
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/trial/3242190157975248621`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/7048214955354463303
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/7048214955354463303`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/analytics
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/analytics`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/analytics/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/analytics/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/analytics/3831789890794827543
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/analytics/3831789890794827543`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/analytics/ai-accuracy
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/analytics/ai-accuracy`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/analytics/ai-accuracy/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/analytics/ai-accuracy/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/analytics/channels%3Ffrom=from&to=to
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/analytics/channels (from,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/analytics/channels/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/analytics/channels/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/analytics/delivery-funnel%3Ffrom=from&to=to
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/analytics/delivery-funnel (from,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/analytics/delivery-funnel/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/analytics/delivery-funnel/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/analytics/engagement%3Ffrom=from&to=to
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/analytics/engagement (from,to)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/analytics/engagement/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/analytics/engagement/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/823884732588201038
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/823884732588201038`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions%3Fstatus=status
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions (status)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/9163479411241028119
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/9163479411241028119`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/id
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/id`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/id/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/id/8754287014110382717
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/id/8754287014110382717`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/debug
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/debug`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/debug/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/debug/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/debug/5086599421098983452
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/debug/5086599421098983452`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/debug/entityType
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/debug/entityType`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/debug/entityType/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/debug/entityType/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/debug/entityType/888717895653256883
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/debug/entityType/888717895653256883`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/debug/entityType/entityId
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/debug/entityType/entityId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/debug/entityType/entityId/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/debug/entityType/entityId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/features
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/features`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/features/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/features/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/features/3236107985489262136
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/features/3236107985489262136`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/optimizer
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/optimizer`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/optimizer/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/optimizer/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/optimizer/4934297036502368993
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/optimizer/4934297036502368993`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/optimizer/recommendations%3Fsince=since
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/optimizer/recommendations (since)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/optimizer/recommendations/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/optimizer/recommendations/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/policies
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/policies`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/policies%3Fscope=scope
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/policies (scope)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/policies/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/policies/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/policies/768156717424851749
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/policies/768156717424851749`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/policies/conflicts%3Fscope=scope
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/policies/conflicts (scope)`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/policies/conflicts/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/policies/conflicts/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/policy-vocabulary
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/policy-vocabulary`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/policy-vocabulary/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/policy-vocabulary/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/predictive
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/predictive`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/predictive/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/predictive/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/predictive/17400824976690603
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/predictive/17400824976690603`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/predictive/invoice
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/predictive/invoice`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/predictive/invoice/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/predictive/invoice/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/predictive/invoice/853462926999752468
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/predictive/invoice/853462926999752468`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/predictive/invoice/invoiceId
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/predictive/invoice/invoiceId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/predictive/invoice/invoiceId/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/predictive/invoice/invoiceId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/predictive/portfolio
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/predictive/portfolio`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/predictive/portfolio/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/predictive/portfolio/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/timeline
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/timeline`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/timeline/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/timeline/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/timeline/7091463607242574912
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/timeline/7091463607242574912`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/timeline/entityType
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/timeline/entityType`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/timeline/entityType/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/timeline/entityType/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/timeline/entityType/4812550935804259950
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/timeline/entityType/4812550935804259950`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/timeline/entityType/entityId
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/timeline/entityType/entityId`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/timeline/entityType/entityId/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/timeline/entityType/entityId/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflow-catalog
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflow-catalog`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflow-catalog/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflow-catalog/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows/3387502888362756424
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows/3387502888362756424`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/6689462803993160336
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/6689462803993160336`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/versions
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/versions`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/versions/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/versions/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/versions/2769288005250419268
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/versions/2769288005250419268`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/versions/version
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/versions/version`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/versions/version/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/versions/version/`
  * Method: `GET`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/accounts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/accounts/id ()({code,name,accountType,isFrozen,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/accounts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/accounts/id/ ()({code,name,accountType,isFrozen,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/asset-categories/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/asset-categories/id ()({name,assetAccountId,accumulatedDepreciationAccountId,depreciationAccountId,method,usefulLifeMonths,residualPercent,incomeTaxRate,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/asset-categories/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/asset-categories/id ()({name,assetAccountId,accumulatedDepreciationAccountId,depreciationAccountId,method,usefulLifeMonths,residualPercent,incomeTaxRate,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/asset-categories/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/asset-categories/id/ ()({name,assetAccountId,accumulatedDepreciationAccountId,depreciationAccountId,method,usefulLifeMonths,residualPercent,incomeTaxRate,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/id ()({name,description,categoryId,shopId,purchaseDate,grossCost,residualValue,method,usefulLifeMonths,depreciationStartDate,openingAccumulatedDepreciation,supplierBillItemId,incomeTaxOpeningWdv,remarks})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/id ()({name,description,categoryId,shopId,purchaseDate,grossCost,residualValue,method,usefulLifeMonths,depreciationStartDate,openingAccumulatedDepreciation,supplierBillItemId,incomeTaxOpeningWdv,remarks})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/id/ ()({name,description,categoryId,shopId,purchaseDate,grossCost,residualValue,method,usefulLifeMonths,depreciationStartDate,openingAccumulatedDepreciation,supplierBillItemId,incomeTaxOpeningWdv,remarks})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id ()({bankName,branch,accountHolder,accountNumber,ifsc,swift,kind,shopId,isDefault,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id ()({bankName,branch,accountHolder,accountNumber,ifsc,swift,kind,shopId,isDefault,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/ ()({bankName,branch,accountHolder,accountNumber,ifsc,swift,kind,shopId,isDefault,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id ()({guaranteeNumber,bankAccountId,bankName,branch,partyType,partyId,beneficiary,purpose,amount,issueDate,expiryDate,claimExpiryDate,marginMoney,charges,fixedDepositNumber,notes})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id ()({guaranteeNumber,bankAccountId,bankName,branch,partyType,partyId,beneficiary,purpose,amount,issueDate,expiryDate,claimExpiryDate,marginMoney,charges,fixedDepositNumber,notes})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/ ()({guaranteeNumber,bankAccountId,bankName,branch,partyType,partyId,beneficiary,purpose,amount,issueDate,expiryDate,claimExpiryDate,marginMoney,charges,fixedDepositNumber,notes})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-rules/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-rules/id ()({bankAccountId,side,matchText,amountMin,amountMax,name,priority,isActive,action,accountId,shopId,remarks})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-rules/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-rules/id ()({bankAccountId,side,matchText,amountMin,amountMax,name,priority,isActive,action,accountId,shopId,remarks})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-rules/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-rules/id/ ()({bankAccountId,side,matchText,amountMin,amountMax,name,priority,isActive,action,accountId,shopId,remarks})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/billing-plans/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/billing-plans/id ()({name,description,price,frequency,gstRate,hsnCode,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/billing-plans/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/billing-plans/id ()({name,description,price,frequency,gstRate,hsnCode,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/billing-plans/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/billing-plans/id/ ()({name,description,price,frequency,gstRate,hsnCode,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/id ()({fiscalYearId,costCenterId,monthlyDistributionId,annualAction,monthlyAction,remarks,accounts:[{accountId,amount}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/id ()({fiscalYearId,costCenterId,monthlyDistributionId,annualAction,monthlyAction,remarks,accounts:[{accountId,amount}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/id/ ()({fiscalYearId,costCenterId,monthlyDistributionId,annualAction,monthlyAction,remarks,accounts:[{accountId,amount}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id ()({name,bankAccountId,paper,widthMm,heightMm,offsetXMm,offsetYMm,fontSizePt,dateStyle,acPayee,printAccountNumber,signatoryText,layout:{date:{x,y,spacing},payee:{x,y,width},amountWords:{x,y,width,lineHeight},amountFigures:{x,y},accountNumber:{x,y},signatory:{x,y},acPayee:{x,y}}})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id ()({name,bankAccountId,paper,widthMm,heightMm,offsetXMm,offsetYMm,fontSizePt,dateStyle,acPayee,printAccountNumber,signatoryText,layout:{date:{x,y,spacing},payee:{x,y,width},amountWords:{x,y,width,lineHeight},amountFigures:{x,y},accountNumber:{x,y},signatory:{x,y},acPayee:{x,y}}})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id/ ()({name,bankAccountId,paper,widthMm,heightMm,offsetXMm,offsetYMm,fontSizePt,dateStyle,acPayee,printAccountNumber,signatoryText,layout:{date:{x,y,spacing},payee:{x,y,width},amountWords:{x,y,width,lineHeight},amountFigures:{x,y},accountNumber:{x,y},signatory:{x,y},acPayee:{x,y}}})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/einvoicing
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/einvoicing ()({enabled})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/einvoicing/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/einvoicing/ ()({enabled})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/ewaybills
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/ewaybills ()({enabled})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/ewaybills/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/ewaybills/ ()({enabled})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id ()({shopId,financier,reference,discountDate,dueDate,invoiceIds:[],loanAmount,charges,bankAccountId,loanAccountId,chargesAccountId,remarks})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id ()({shopId,financier,reference,discountDate,dueDate,invoiceIds:[],loanAmount,charges,bankAccountId,loanAccountId,chargesAccountId,remarks})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/ ()({shopId,financier,reference,discountDate,dueDate,invoiceIds:[],loanAmount,charges,bankAccountId,loanAccountId,chargesAccountId,remarks})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/monthly-distributions/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/monthly-distributions/id ()({name,description,months:[{month,percent}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/monthly-distributions/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/monthly-distributions/id/ ()({name,description,months:[{month,percent}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/periods/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/periods/id ()({status})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/periods/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/periods/id/ ()({status})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id ()({name,entryType,reference,remarks,frequency,startDate,endDate,repeatOnLastDay,postAutomatically,approverId,lines:[{accountId,debit,credit,shopId,costCenterId,partyType,partyId,remarks}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id ()({name,entryType,reference,remarks,frequency,startDate,endDate,repeatOnLastDay,postAutomatically,approverId,lines:[{accountId,debit,credit,shopId,costCenterId,partyType,partyId,remarks}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/ ()({name,entryType,reference,remarks,frequency,startDate,endDate,repeatOnLastDay,postAutomatically,approverId,lines:[{accountId,debit,credit,shopId,costCenterId,partyType,partyId,remarks}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/settings
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/settings ()({staleRateDays,allowStaleRates,journalApprovalThreshold,paymentApprovalThreshold,agingBuckets:[],overBillingPercent,lateFeeFixed,lateFeeAnnualPercent,lateFeeGraceDays,lateFeeGstRate,defaultCustomerTermsId,defaultSupplierTermsId,pan,tan})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/settings
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/settings ()({staleRateDays,allowStaleRates,journalApprovalThreshold,paymentApprovalThreshold,agingBuckets:[],overBillingPercent,lateFeeFixed,lateFeeAnnualPercent,lateFeeGraceDays,lateFeeGstRate,defaultCustomerTermsId,defaultSupplierTermsId,pan,tan})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/settings
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/settings ()({staleRateDays,allowStaleRates,journalApprovalThreshold,paymentApprovalThreshold,agingBuckets:[{}],overBillingPercent,lateFeeFixed,lateFeeAnnualPercent,lateFeeGraceDays,lateFeeGstRate,defaultCustomerTermsId,defaultSupplierTermsId,pan,tan})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/settings
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/settings ()({staleRateDays,allowStaleRates,journalApprovalThreshold,paymentApprovalThreshold,agingBuckets:[{}],overBillingPercent,lateFeeFixed,lateFeeAnnualPercent,lateFeeGraceDays,lateFeeGstRate,defaultCustomerTermsId,defaultSupplierTermsId,pan,tan})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/settings/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/settings/ ()({staleRateDays,allowStaleRates,journalApprovalThreshold,paymentApprovalThreshold,agingBuckets:[{}],overBillingPercent,lateFeeFixed,lateFeeAnnualPercent,lateFeeGraceDays,lateFeeGstRate,defaultCustomerTermsId,defaultSupplierTermsId,pan,tan})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-types/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-types/id ()({name,shareClass,faceValue,authorisedShares,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-types/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-types/id/ ()({name,shareClass,faceValue,authorisedShares,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/shareholders/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/shareholders/id ()({name,folioNumber,kind,pan,email,phone,address,remarks,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/shareholders/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/shareholders/id ()({name,folioNumber,kind,pan,email,phone,address,remarks,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/shareholders/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/shareholders/id/ ()({name,folioNumber,kind,pan,email,phone,address,remarks,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/id ()({name,description,basis,rows:[{kind,label,code,accountIds:[],accountTypes:[],creditPositive,formula,isPercent,bold,indent,hidden}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/id ()({name,description,basis,rows:[{kind,label,code,accountIds:[],accountTypes:[],creditPositive,formula,isPercent,bold,indent,hidden}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/id/ ()({name,description,basis,rows:[{kind,label,code,accountIds:[],accountTypes:[],creditPositive,formula,isPercent,bold,indent,hidden}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/id ()({customerId,startDate,endDate,billInAdvance,spreadRevenue,paymentTermsTemplateId,remarks,items:[{planId,description,quantity,unitPrice}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/id ()({customerId,startDate,endDate,billInAdvance,spreadRevenue,paymentTermsTemplateId,remarks,items:[{planId,description,quantity,unitPrice}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/ ()({customerId,startDate,endDate,billInAdvance,spreadRevenue,paymentTermsTemplateId,remarks,items:[{planId,description,quantity,unitPrice}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/id ()({description,itemTaxTemplateId})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/id/ ()({description,itemTaxTemplateId})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/item-tax-templates/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/item-tax-templates/id ()({name,gstRate,cessRate,cessPerUnit,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/item-tax-templates/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/item-tax-templates/id/ ()({name,gstRate,cessRate,cessPerUnit,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/luts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/luts/id ()({referenceNumber,validFrom,validTo})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/luts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/luts/id/ ()({referenceNumber,validFrom,validTo})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/registrations/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/registrations/id ()({legalName,tradeName,registrationType,address,location,pincode,isDefault,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/registrations/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/registrations/id ()({legalName,tradeName,registrationType,address,location,pincode,isDefault,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/registrations/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/registrations/id/ ()({legalName,tradeName,registrationType,address,location,pincode,isDefault,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/rules/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/rules/id ()({kind,priority,supply,partyRegistered,gstRegistrationId,partyStateCode,taxCategoryId,taxTemplateId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/rules/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/rules/id ()({kind,priority,supply,partyRegistered,gstRegistrationId,partyStateCode,taxCategoryId,taxTemplateId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/rules/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/rules/id/ ()({kind,priority,supply,partyRegistered,gstRegistrationId,partyStateCode,taxCategoryId,taxTemplateId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/shops/shopId/registration
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/shops/shopId/registration ()({gstRegistrationId})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/shops/shopId/registration/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/shops/shopId/registration/ ()({gstRegistrationId})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/templates/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/templates/id ()({name,taxCategoryId,components:[{component,accountId}],isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/templates/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/templates/id/ ()({name,taxCategoryId,components:[{component,accountId}],isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/certificates/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/certificates/id ()({supplierId,sectionId,certificateNumber,rate,limitAmount,validFrom,validTo})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/certificates/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/certificates/id ()({supplierId,sectionId,certificateNumber,rate,limitAmount,validFrom,validTo})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/certificates/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/certificates/id/ ()({supplierId,sectionId,certificateNumber,rate,limitAmount,validFrom,validTo})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/sections/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/sections/id ()({code,name,rateIndividual,rateOther,rateNoPan,singleThreshold,annualThreshold,onExcessOnly,accountId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/sections/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/sections/id ()({code,name,rateIndividual,rateOther,rateNoPan,singleThreshold,annualThreshold,onExcessOnly,accountId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/sections/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/sections/id/ ()({code,name,rateIndividual,rateOther,rateNoPan,singleThreshold,annualThreshold,onExcessOnly,accountId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/settings
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/settings ()({provider,intentModel,reasoningModel,escalationModel,featureFlags,dailyRequestLimit,monthlyTokenLimit,monthlyCostCentsLimit})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/settings
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/settings ()({provider,intentModel,reasoningModel,escalationModel,featureFlags,dailyRequestLimit,monthlyTokenLimit,monthlyCostCentsLimit})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/settings/
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/settings/ ()({provider,intentModel,reasoningModel,escalationModel,featureFlags,dailyRequestLimit,monthlyTokenLimit,monthlyCostCentsLimit})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/devices/id
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/devices/id ()({nickname})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/devices/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/devices/id/ ()({nickname})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/id
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/id ()({url,events:[],description,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/id
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/id ()({url,events:[],description,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/id/ ()({url,events:[],description,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password ()({currentPassword,newPassword})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password/ ()({currentPassword,newPassword})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/profile
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/profile ()({name,shopName})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/profile/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/profile/ ()({name,shopName})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/id
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/id ()({barcodeType,isPrimary,supplierId})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/id/ ()({barcodeType,isPrimary,supplierId})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/companies/id
  * Node Name: `http://127.0.0.1:3000/api/v1/companies/id ()({companyCode,companyName,address,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/companies/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/companies/id/ ()({companyCode,companyName,address,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/companies/id/branding
  * Node Name: `http://127.0.0.1:3000/api/v1/companies/id/branding ()({})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/companies/id/branding/
  * Node Name: `http://127.0.0.1:3000/api/v1/companies/id/branding/ ()({})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/contracts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/contracts/id ()({shopId,supplierId,rfqId,title,paymentTerms,startDate,endDate,notes,items:[{productId,description,quantity,uom,unitPrice}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/contracts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/contracts/id ()({shopId,supplierId,rfqId,title,paymentTerms,startDate,endDate,notes,items:[{productId,description,quantity,uom,unitPrice}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/contracts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/contracts/id/ ()({shopId,supplierId,rfqId,title,paymentTerms,startDate,endDate,notes,items:[{productId,description,quantity,uom,unitPrice}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/customer-groups/id
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/customer-groups/id ()({name,parentId,isGroup,isActive,isDefault})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/customer-groups/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/customer-groups/id/ ()({name,parentId,isGroup,isActive,isDefault})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/sales-persons/id
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/sales-persons/id ()({name,parentId,isGroup,isActive,userId,commissionRate})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/sales-persons/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/sales-persons/id/ ()({name,parentId,isGroup,isActive,userId,commissionRate})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/territories/id
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/territories/id ()({name,parentId,isGroup,isActive,isDefault})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/territories/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/territories/id/ ()({name,parentId,isGroup,isActive,isDefault})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/addresses/addressId
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/addresses/addressId ()({"label":"Warehouse","isBilling":true,"isShipping":true,"isDefaultShipping":true,"line1":"John Doe","line2":"John Doe","city":East Romaineburgh,"state":Oklahoma,"postalCode":"John Doe","country":"John Doe","gstin":"John Doe","phone":9999999999,"isActive":true})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/addresses/addressId/
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/addresses/addressId/ ()({"label":"Warehouse","isBilling":true,"isShipping":true,"isDefaultShipping":true,"line1":"John Doe","line2":"John Doe","city":East Romaineburgh,"state":Oklahoma,"postalCode":"John Doe","country":"John Doe","gstin":"John Doe","phone":9999999999,"isActive":true})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/contacts/contactId
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/contacts/contactId ()({"name":"ZAP","designation":"Purchase manager","email":zaproxy@example.com,"phone":9999999999,"isPrimary":true,"isActive":true})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/contacts/contactId/
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/contacts/contactId/ ()({"name":"ZAP","designation":"Purchase manager","email":zaproxy@example.com,"phone":9999999999,"isPrimary":true,"isActive":true})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id ()({customFields:{},customerCode,customerName,email,phone,taxId,pan,street,city,state,postalCode,country,shippingAddress,creditLimit,paymentTerms,shopId,customerGroupId,territoryId,salesPersonId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id ()({customFields:{},customerCode,customerName,email,phone,taxId,pan,street,city,state,postalCode,country,shippingAddress,creditLimit,paymentTerms,shopId,customerGroupId,territoryId,salesPersonId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id/ ()({customFields:{},customerCode,customerName,email,phone,taxId,pan,street,city,state,postalCode,country,shippingAddress,creditLimit,paymentTerms,shopId,customerGroupId,territoryId,salesPersonId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock/id
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock/id ()({damageDate,shopId,productId,damagedQuantity,reason,remarks,serialNumbers:[]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock/id
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock/id ()({damageDate,shopId,productId,damagedQuantity,reason,remarks,serialNumbers:[]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock/id/ ()({damageDate,shopId,productId,damagedQuantity,reason,remarks,serialNumbers:[]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes/id
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes/id ()({items:[{salesOrderItemId,quantity,serialNumbers:[]}],notes})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes/id/ ()({items:[{salesOrderItemId,quantity,serialNumbers:[]}],notes})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/deviceId/active
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/deviceId/active`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/deviceId/active/
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/deviceId/active/`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/deviceId/inactive
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/deviceId/inactive`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/deviceId/inactive/
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/deviceId/inactive/`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/deviceId/push-token
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/deviceId/push-token ()({deviceId,pushToken})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/deviceId/push-token/
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/deviceId/push-token/ ()({deviceId,pushToken})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id ()({supplyType,subType,transactionType,documentType,documentNumber,documentDate,fromGstin,fromName,fromAddress1,fromAddress2,fromPlace,fromPincode,fromStateCode,toGstin,toName,toAddress1,toAddress2,toPlace,toPincode,toStateCode,transporterGstin,transporterName,transporterId,transportMode,transDocNumber,transDocDate,vehicleNumber,vehicleType,distanceKm,items:[{productId,productName,description,hsnCode,quantity,unit,taxableAmount,gstRate,cgst,sgst,igst,cess,total}],remarks})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id ()({supplyType,subType,transactionType,documentType,documentNumber,documentDate,fromGstin,fromName,fromAddress1,fromAddress2,fromPlace,fromPincode,fromStateCode,toGstin,toName,toAddress1,toAddress2,toPlace,toPincode,toStateCode,transporterGstin,transporterName,transporterId,transportMode,transDocNumber,transDocDate,vehicleNumber,vehicleType,distanceKm,items:[{productId,productName,description,hsnCode,quantity,unit,taxableAmount,gstRate,cgst,sgst,igst,cess,total}],remarks})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/ ()({supplyType,subType,transactionType,documentType,documentNumber,documentDate,fromGstin,fromName,fromAddress1,fromAddress2,fromPlace,fromPincode,fromStateCode,toGstin,toName,toAddress1,toAddress2,toPlace,toPincode,toStateCode,transporterGstin,transporterName,transporterId,transportMode,transDocNumber,transDocDate,vehicleNumber,vehicleType,distanceKm,items:[{productId,productName,description,hsnCode,quantity,unit,taxableAmount,gstRate,cgst,sgst,igst,cess,total}],remarks})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/portal/transporter
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/portal/transporter ()({transporterId,transporterName})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/portal/transporter/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/portal/transporter/ ()({transporterId,transporterName})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/portal/vehicle
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/portal/vehicle ()({vehicleNumber,fromPlace,fromStateCode,reason,remark,transportMode,transDocNumber,transDocDate})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/portal/vehicle
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/portal/vehicle ()({vehicleNumber,fromPlace,fromStateCode,reason,remark,transportMode,transDocNumber,transDocDate})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/portal/vehicle/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/portal/vehicle/ ()({vehicleNumber,fromPlace,fromStateCode,reason,remark,transportMode,transDocNumber,transDocDate})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues/id
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues/id ()({customFields:{},giDate,shopId,issueType,otherReason,issueReason,remarks,items:[{productId,quantity,uom,serialNumbers:[]}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues/id
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues/id ()({customFields:{},giDate,shopId,issueType,otherReason,issueReason,remarks,items:[{productId,quantity,uom,serialNumbers:[]}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues/id/ ()({customFields:{},giDate,shopId,issueType,otherReason,issueReason,remarks,items:[{productId,quantity,uom,serialNumbers:[]}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/id ()({customFields:{},grDate,shopId,purchaseOrderId,receiptType,receiptSource,inwardShift,supplierName,supplierRef,remarks,items:[{productId,quantity,uom,purchaseRate,batchNumber,serialNumber,serialNumbers:[],expiryDate,storageLocationId}],idempotencyKey})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/id
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/id ()({customFields:{},grDate,shopId,purchaseOrderId,receiptType,receiptSource,inwardShift,supplierName,supplierRef,remarks,items:[{productId,quantity,uom,purchaseRate,batchNumber,serialNumber,serialNumbers:[],expiryDate,storageLocationId}],idempotencyKey})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/id/ ()({customFields:{},grDate,shopId,purchaseOrderId,receiptType,receiptSource,inwardShift,supplierName,supplierRef,remarks,items:[{productId,quantity,uom,purchaseRate,batchNumber,serialNumber,serialNumbers:[],expiryDate,storageLocationId}],idempotencyKey})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP ()({})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/ ()({})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP ()({})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/ ()({})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices/id/export-details
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices/id/export-details ()({exportCountry,exportPortCode,shippingBillNumber,shippingBillDate})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices/id/export-details/
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices/id/export-details/ ()({exportCountry,exportPortCode,shippingBillNumber,shippingBillDate})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/id/read
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/id/read`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/id/read/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/id/read/`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/read-all
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/read-all`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/read-all/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/read-all/`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id/`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/profiles/id
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/profiles/id ()({name,shopId,priceListId,paymentMethods:[],defaultCustomerId,receiptFormat,receiptFooter,isDefault,isActive,requiresShift})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/profiles/id
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/profiles/id ()({name,shopId,priceListId,paymentMethods:[],defaultCustomerId,receiptFormat,receiptFooter,isDefault,isActive,requiresShift})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/profiles/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/profiles/id/ ()({name,shopId,priceListId,paymentMethods:[],defaultCustomerId,receiptFormat,receiptFooter,isDefault,isActive,requiresShift})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/items/itemId
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/items/itemId ()({productId,uom,rate,validFrom,validUpto})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/items/itemId
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/items/itemId ()({productId,uom,rate,validFrom,validUpto})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/items/itemId/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/items/itemId/ ()({productId,uom,rate,validFrom,validUpto})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/id
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/id ()({name,kind,currency,isDefault,shopId,customerId,customerGroupId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/id
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/id ()({name,kind,currency,isDefault,shopId,customerId,customerGroupId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/id/ ()({name,kind,currency,isDefault,shopId,customerId,customerGroupId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/rules/id
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/rules/id ()({name,kind,isActive,priority,stackable,stopFurther,scope,productId,category,brand,customerId,customerGroupId,shopId,minQty,maxQty,minAmount,maxAmount,discountPercent,rate,freeQty,validFrom,validUpto})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/rules/id
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/rules/id ()({name,kind,isActive,priority,stackable,stopFurther,scope,productId,category,brand,customerId,customerGroupId,shopId,minQty,maxQty,minAmount,maxAmount,discountPercent,rate,freeQty,validFrom,validUpto})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/rules/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/rules/id/ ()({name,kind,isActive,priority,stackable,stopFurther,scope,productId,category,brand,customerId,customerGroupId,shopId,minQty,maxQty,minAmount,maxAmount,discountPercent,rate,freeQty,validFrom,validUpto})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id ()({customFields:{},productCode,description,uom,category,hsnCode,materialGroup,drawingReference,brand,taxPreference,gstRate,purchasePrice,sellingPrice,mrp,expiryTracking,isSerialised,warrantyMonths,isActive,plants:[{id,shopId,storageLocationId,openingStock,batchNumber,expiryDate,minStockLevel,maxStockLevel,reorderQty,isActive}],specifications:[{label,value}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id ()({customFields:{},productCode,description,uom,category,hsnCode,materialGroup,drawingReference,brand,taxPreference,gstRate,purchasePrice,sellingPrice,mrp,expiryTracking,isSerialised,warrantyMonths,isActive,plants:[{id,shopId,storageLocationId,openingStock,batchNumber,expiryDate,minStockLevel,maxStockLevel,reorderQty,isActive}],specifications:[{label,value}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id/ ()({customFields:{},productCode,description,uom,category,hsnCode,materialGroup,drawingReference,brand,taxPreference,gstRate,purchasePrice,sellingPrice,mrp,expiryTracking,isSerialised,warrantyMonths,isActive,plants:[{id,shopId,storageLocationId,openingStock,batchNumber,expiryDate,minStockLevel,maxStockLevel,reorderQty,isActive}],specifications:[{label,value}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id ()({customFields:{},supplierId,materialRequestId,poNumber,poDate,shopId,contractId,rfqId,supplier,remarks,items:[{productId,lineDescription,lineCategory,rfqItemId,orderQty,rate,uom}],idempotencyKey,sendToSupplier,confirmOnSend,ifUnmodifiedSince})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id ()({customFields:{},supplierId,materialRequestId,poNumber,poDate,shopId,contractId,rfqId,supplier,remarks,items:[{productId,lineDescription,lineCategory,rfqItemId,orderQty,rate,uom}],idempotencyKey,sendToSupplier,confirmOnSend,ifUnmodifiedSince})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/ ()({customFields:{},supplierId,materialRequestId,poNumber,poDate,shopId,contractId,rfqId,supplier,remarks,items:[{productId,lineDescription,lineCategory,rfqItemId,orderQty,rate,uom}],idempotencyKey,sendToSupplier,confirmOnSend,ifUnmodifiedSince})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations/id
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations/id ()({rfqId,supplierId,quoteDate,notes,items:[{rfqItemId,productId,description,quantity,uom,specifications,unitPrice}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations/id
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations/id ()({rfqId,supplierId,quoteDate,notes,items:[{rfqItemId,productId,description,quantity,uom,specifications,unitPrice}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations/id/ ()({rfqId,supplierId,quoteDate,notes,items:[{rfqItemId,productId,description,quantity,uom,specifications,unitPrice}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id ()({shopId,returnDate,goodsReceiptId,supplierRef,remarks,internalCcEmail,items:[{goodsReceiptItemId,returnQty,reasonCode,serialNumbers:[]}],idempotencyKey})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id ()({shopId,returnDate,goodsReceiptId,supplierRef,remarks,internalCcEmail,items:[{goodsReceiptItemId,returnQty,reasonCode,serialNumbers:[]}],idempotencyKey})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/ ()({shopId,returnDate,goodsReceiptId,supplierRef,remarks,internalCcEmail,items:[{goodsReceiptItemId,returnQty,reasonCode,serialNumbers:[]}],idempotencyKey})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id ()({materialRequestId,shopId,rfqDate,deadline,title,notes,suppliers:[],items:[{productId,description,quantity,uom,specifications}],ifUnmodifiedSince})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id ()({materialRequestId,shopId,rfqDate,deadline,title,notes,suppliers:[],items:[{productId,description,quantity,uom,specifications}],ifUnmodifiedSince})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id/ ()({materialRequestId,shopId,rfqDate,deadline,title,notes,suppliers:[],items:[{productId,description,quantity,uom,specifications}],ifUnmodifiedSince})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id ()({customFields:{},orderDate,expectedDate,customerId,salesPersonId,remarks,gstSupplyType,placeOfSupply,items:[{productId,quantity,uom,unitPrice,discountAmount,taxRate,cgstRate,sgstRate,igstRate,cessRate,cessPerUnit,isFree}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id ()({customFields:{},orderDate,expectedDate,customerId,salesPersonId,remarks,gstSupplyType,placeOfSupply,items:[{productId,quantity,uom,unitPrice,discountAmount,taxRate,cgstRate,sgstRate,igstRate,cessRate,cessPerUnit,isFree}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/ ()({customFields:{},orderDate,expectedDate,customerId,salesPersonId,remarks,gstSupplyType,placeOfSupply,items:[{productId,quantity,uom,unitPrice,discountAmount,taxRate,cgstRate,sgstRate,igstRate,cessRate,cessPerUnit,isFree}]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/id
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/id ()({shopId,customerId,quoteDate,validUntil,remarks,items:[{productId,quantity,uom,unitPrice,isFree}],idempotencyKey})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/id
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/id ()({shopId,customerId,quoteDate,validUntil,remarks,items:[{productId,quantity,uom,unitPrice,isFree}],idempotencyKey})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/id/ ()({shopId,customerId,quoteDate,validUntil,remarks,items:[{productId,quantity,uom,unitPrice,isFree}],idempotencyKey})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/serial-numbers/id
  * Node Name: `http://127.0.0.1:3000/api/v1/serial-numbers/id ()({warrantyEnd,notes})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/serial-numbers/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/serial-numbers/id/ ()({warrantyEnd,notes})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id ()({})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/ ()({})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address ()({})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address/ ()({})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops/id
  * Node Name: `http://127.0.0.1:3000/api/v1/shops/id ()({shopNumber,shopName,address,taxId,contactPerson,mobile,email,companyId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops/id
  * Node Name: `http://127.0.0.1:3000/api/v1/shops/id ()({shopNumber,shopName,address,taxId,contactPerson,mobile,email,companyId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/shops/id/ ()({shopNumber,shopName,address,taxId,contactPerson,mobile,email,companyId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops/id/branding
  * Node Name: `http://127.0.0.1:3000/api/v1/shops/id/branding ()({})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops/id/branding/
  * Node Name: `http://127.0.0.1:3000/api/v1/shops/id/branding/ ()({})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/id/items/itemId
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/id/items/itemId ()({countedQty,varianceReason,notes,serialNumbers:[]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/id/items/itemId/
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/id/items/itemId/ ()({countedQty,varianceReason,notes,serialNumbers:[]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/storage-locations/id
  * Node Name: `http://127.0.0.1:3000/api/v1/storage-locations/id ()({shopId,code,name,description,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/storage-locations/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/storage-locations/id/ ()({shopId,code,name,description,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/addresses/addressId
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/addresses/addressId ()({label,isBilling,isShipping,isDefaultShipping,line1,line2,city,state,postalCode,country,gstin,phone,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/addresses/addressId
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/addresses/addressId ()({label,isBilling,isShipping,isDefaultShipping,line1,line2,city,state,postalCode,country,gstin,phone,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/addresses/addressId/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/addresses/addressId/ ()({label,isBilling,isShipping,isDefaultShipping,line1,line2,city,state,postalCode,country,gstin,phone,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/contacts/contactId
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/contacts/contactId ()({name,designation,email,phone,isPrimary,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/contacts/contactId/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/contacts/contactId/ ()({name,designation,email,phone,isPrimary,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id ()({customFields:{},supplierCode,supplierName,companyId,taxId,vatNumber,tdsSectionId,rating,categories:[],contactPerson,email,phone,street,city,state,postalCode,country,paymentTerms,bankName,accountNumber,routingNumber,iban,isActive,idempotencyKey})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id ()({customFields:{},supplierCode,supplierName,companyId,taxId,vatNumber,tdsSectionId,rating,categories:[],contactPerson,email,phone,street,city,state,postalCode,country,paymentTerms,bankName,accountNumber,routingNumber,iban,isActive,idempotencyKey})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/ ()({customFields:{},supplierCode,supplierName,companyId,taxId,vatNumber,tdsSectionId,rating,categories:[],contactPerson,email,phone,street,city,state,postalCode,country,paymentTerms,bankName,accountNumber,routingNumber,iban,isActive,idempotencyKey})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/uoms/id
  * Node Name: `http://127.0.0.1:3000/api/v1/uoms/id ()({name,wholeNumber,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/uoms/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/uoms/id/ ()({name,wholeNumber,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/id
  * Node Name: `http://127.0.0.1:3000/api/v1/users/id ()({name,email,password,roleId,shopId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/id
  * Node Name: `http://127.0.0.1:3000/api/v1/users/id ()({name,email,password,roleId,shopId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/users/id/ ()({name,email,password,roleId,shopId,isActive})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/roles/roleName/permissions
  * Node Name: `http://127.0.0.1:3000/api/v1/users/roles/roleName/permissions ()({permissions:[]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/roles/roleName/permissions/
  * Node Name: `http://127.0.0.1:3000/api/v1/users/roles/roleName/permissions/ ()({permissions:[]})`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/policies/id
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/policies/id`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/policies/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/policies/id/`
  * Method: `PATCH`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/account-merges
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/account-merges ()({sourceAccountId,targetAccountId,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/account-merges/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/account-merges/ ()({sourceAccountId,targetAccountId,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/accounts
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/accounts ()({parentId,code,name,accountType,isGroup,currency})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/accounts
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/accounts ()({parentId,code,name,accountType,isGroup,currency})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/accounts/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/accounts/ ()({parentId,code,name,accountType,isGroup,currency})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/activate
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/activate`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/activate/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/activate/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/asset-categories
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/asset-categories ()({name,assetAccountId,accumulatedDepreciationAccountId,depreciationAccountId,method,usefulLifeMonths,residualPercent,incomeTaxRate,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/asset-categories
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/asset-categories ()({name,assetAccountId,accumulatedDepreciationAccountId,depreciationAccountId,method,usefulLifeMonths,residualPercent,incomeTaxRate,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/asset-categories/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/asset-categories/ ()({name,assetAccountId,accumulatedDepreciationAccountId,depreciationAccountId,method,usefulLifeMonths,residualPercent,incomeTaxRate,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/asset-categories/usual
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/asset-categories/usual`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/asset-categories/usual/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/asset-categories/usual/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets ()({name,description,categoryId,shopId,purchaseDate,grossCost,residualValue,method,usefulLifeMonths,depreciationStartDate,openingAccumulatedDepreciation,supplierBillItemId,incomeTaxOpeningWdv,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets ()({name,description,categoryId,shopId,purchaseDate,grossCost,residualValue,method,usefulLifeMonths,depreciationStartDate,openingAccumulatedDepreciation,supplierBillItemId,incomeTaxOpeningWdv,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/ ()({name,description,categoryId,shopId,purchaseDate,grossCost,residualValue,method,usefulLifeMonths,depreciationStartDate,openingAccumulatedDepreciation,supplierBillItemId,incomeTaxOpeningWdv,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/depreciation/run
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/depreciation/run`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/depreciation/run/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/depreciation/run/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/id/activate
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/id/activate`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/id/activate/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/id/activate/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/id/cancel ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/id/cancel/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/id/dispose
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/id/dispose ()({disposalDate,kind,proceeds,accountId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/id/dispose
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/id/dispose ()({disposalDate,kind,proceeds,accountId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/assets/id/dispose/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/assets/id/dispose/ ()({disposalDate,kind,proceeds,accountId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts ()({bankName,branch,accountHolder,accountNumber,ifsc,swift,kind,shopId,isDefault,glAccountId,ledgerName,ledgerCode})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts ()({bankName,branch,accountHolder,accountNumber,ifsc,swift,kind,shopId,isDefault,glAccountId,ledgerName,ledgerCode})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/ ()({bankName,branch,accountHolder,accountNumber,ifsc,swift,kind,shopId,isDefault,glAccountId,ledgerName,ledgerCode})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements ()(multipart:sheet,headerRow,mapping,dateOrder)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements/ ()(multipart:sheet,headerRow,mapping,dateOrder)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements/preview ()(multipart:sheet)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-accounts/id/statements/preview/ ()(multipart:sheet)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees ()({kind,guaranteeNumber,bankAccountId,bankName,branch,partyType,partyId,beneficiary,purpose,amount,issueDate,expiryDate,claimExpiryDate,marginMoney,charges,fixedDepositNumber,notes})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees ()({kind,guaranteeNumber,bankAccountId,bankName,branch,partyType,partyId,beneficiary,purpose,amount,issueDate,expiryDate,claimExpiryDate,marginMoney,charges,fixedDepositNumber,notes})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/ ()({kind,guaranteeNumber,bankAccountId,bankName,branch,partyType,partyId,beneficiary,purpose,amount,issueDate,expiryDate,claimExpiryDate,marginMoney,charges,fixedDepositNumber,notes})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/cancel ()({date,notes})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/cancel/ ()({date,notes})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/invoke
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/invoke ()({date,notes})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/invoke/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/invoke/ ()({date,notes})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/release
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/release ()({date,notes})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/release/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-guarantees/id/release/ ()({date,notes})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/auto-match
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/auto-match`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/auto-match/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/auto-match/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/clear
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/clear ()({glEntryIds:[],clearedOn})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/clear/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/clear/ ()({glEntryIds:[],clearedOn})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/unclear
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/unclear ()({glEntryIds:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/unclear/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/accounts/id/unclear/ ()({glEntryIds:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/ignore
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/ignore ()({ignored})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/ignore/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/ignore/ ()({ignored})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/journal
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/journal ()({accountId,shopId,remarks,approverId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/journal/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/journal/ ()({accountId,shopId,remarks,approverId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/match
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/match ()({glEntryIds:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/match/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/match/ ()({glEntryIds:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/unmatch
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/unmatch`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/unmatch/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-reconciliation/lines/transactionId/unmatch/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-rules
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-rules ()({bankAccountId,side,matchText,amountMin,amountMax,name,priority,isActive,action,accountId,shopId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-rules
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-rules ()({bankAccountId,side,matchText,amountMin,amountMax,name,priority,isActive,action,accountId,shopId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-rules/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-rules/ ()({bankAccountId,side,matchText,amountMin,amountMax,name,priority,isActive,action,accountId,shopId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-rules/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-rules/preview ()({bankAccountId,side,matchText,amountMin,amountMax})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-rules/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-rules/preview ()({bankAccountId,side,matchText,amountMin,amountMax})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bank-rules/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bank-rules/preview/ ()({bankAccountId,side,matchText,amountMin,amountMax})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/billing-plans
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/billing-plans ()({name,description,price,frequency,gstRate,hsnCode,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/billing-plans
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/billing-plans ()({name,description,price,frequency,gstRate,hsnCode,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/billing-plans/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/billing-plans/ ()({name,description,price,frequency,gstRate,hsnCode,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry ()({shopId,number,date,portCode,supplierBillId,supplierId,sezGstin,dutyAccountId,payableAccountId,remarks,lines:[{description,hsnCode,quantity,uom,assessableValue,customsDuty,gstRate,igst,cess,itcEligible}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry ()({shopId,number,date,portCode,supplierBillId,supplierId,sezGstin,dutyAccountId,payableAccountId,remarks,lines:[{description,hsnCode,quantity,uom,assessableValue,customsDuty,gstRate,igst,cess,itcEligible}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/ ()({shopId,number,date,portCode,supplierBillId,supplierId,sezGstin,dutyAccountId,payableAccountId,remarks,lines:[{description,hsnCode,quantity,uom,assessableValue,customsDuty,gstRate,igst,cess,itcEligible}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/id/void
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/id/void ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/id/void/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/bills-of-entry/id/void/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets ()({fiscalYearId,costCenterId,monthlyDistributionId,annualAction,monthlyAction,remarks,accounts:[{accountId,amount}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets ()({fiscalYearId,costCenterId,monthlyDistributionId,annualAction,monthlyAction,remarks,accounts:[{accountId,amount}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/ ()({fiscalYearId,costCenterId,monthlyDistributionId,annualAction,monthlyAction,remarks,accounts:[{accountId,amount}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/id/activate
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/id/activate`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/id/activate/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/id/activate/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/id/cancel ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/budgets/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/budgets/id/cancel/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates ()({name,bankAccountId,paper,widthMm,heightMm,offsetXMm,offsetYMm,fontSizePt,dateStyle,acPayee,printAccountNumber,signatoryText,layout:{date:{x,y,spacing},payee:{x,y,width},amountWords:{x,y,width,lineHeight},amountFigures:{x,y},accountNumber:{x,y},signatory:{x,y},acPayee:{x,y}}})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates ()({name,bankAccountId,paper,widthMm,heightMm,offsetXMm,offsetYMm,fontSizePt,dateStyle,acPayee,printAccountNumber,signatoryText,layout:{date:{x,y,spacing},payee:{x,y,width},amountWords:{x,y,width,lineHeight},amountFigures:{x,y},accountNumber:{x,y},signatory:{x,y},acPayee:{x,y}}})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates/ ()({name,bankAccountId,paper,widthMm,heightMm,offsetXMm,offsetYMm,fontSizePt,dateStyle,acPayee,printAccountNumber,signatoryText,layout:{date:{x,y,spacing},payee:{x,y,width},amountWords:{x,y,width,lineHeight},amountFigures:{x,y},accountNumber:{x,y},signatory:{x,y},acPayee:{x,y}}})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id/print
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id/print ()({source:{type,id},payee,amount,date})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id/print
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id/print ()({source:{type,id},payee,amount,date})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id/print/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cheque-templates/id/print/ ()({source:{type,id},payee,amount,date})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cost-centers
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cost-centers ()({parentId,code,name,isGroup,shopId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/cost-centers/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/cost-centers/ ()({parentId,code,name,isGroup,shopId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/deferred/process
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/deferred/process ()({upTo})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/deferred/process/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/deferred/process/ ()({upTo})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/einvoices/generate
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/einvoices/generate ()({documentType,documentId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/einvoices/generate/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/einvoices/generate/ ()({documentType,documentId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/einvoices/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/einvoices/id/cancel ()({reason,remark})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/einvoices/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/einvoices/id/cancel/ ()({reason,remark})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/exchange-rates
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/exchange-rates ()({currency,rateDate,rate})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/exchange-rates/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/exchange-rates/ ()({currency,rateDate,rate})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/exchange-rates/bulk
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/exchange-rates/bulk ()({rates:[{currency,rateDate,rate}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/exchange-rates/bulk/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/exchange-rates/bulk/ ()({rates:[{currency,rateDate,rate}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fiscal-years
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fiscal-years ()({startYear})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fiscal-years/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fiscal-years/ ()({startYear})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id/close
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id/close ()({closingAccountId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id/close/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id/close/ ()({closingAccountId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id/reopen
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id/reopen ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id/reopen/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fiscal-years/id/reopen/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fx-revaluations
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fx-revaluations ()({date,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/ ()({date,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/id/cancel ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/id/cancel/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/preview ()({date})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/fx-revaluations/preview/ ()({date})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/gstin/lookup
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/gstin/lookup ()({gstin,refresh})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/gstin/lookup/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/gstin/lookup/ ()({gstin,refresh})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/party-gstins/check
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/party-gstins/check ()({limit})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/party-gstins/check/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/party-gstins/check/ ()({limit})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/verify`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/verify/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/verify/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings ()({month,registrationId,itc,filedOn,arn})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings ()({month,registrationId,itc,filedOn,arn})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings/ ()({month,registrationId,itc,filedOn,arn})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings/id/undo
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings/id/undo ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings/id/undo/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-reports/gstr3b/filings/id/undo/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b ()(multipart:replace)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/ ()(multipart:replace)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/accept
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/accept ()({note})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/accept/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/accept/ ()({note})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/link
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/link ()({supplierBillId,supplierReturnId,billOfEntryId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/link/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/link/ ()({supplierBillId,supplierReturnId,billOfEntryId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/unaccept
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/unaccept`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/unaccept/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/unaccept/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/unlink
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/unlink`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/unlink/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/documents/documentId/unlink/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/rematch
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/rematch`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/rematch/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gstr2b/id/rematch/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/health/run
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/health/run`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/health/run/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/health/run/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings ()({shopId,financier,reference,discountDate,dueDate,invoiceIds:[],loanAmount,charges,bankAccountId,loanAccountId,chargesAccountId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings ()({shopId,financier,reference,discountDate,dueDate,invoiceIds:[],loanAmount,charges,bankAccountId,loanAccountId,chargesAccountId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/ ()({shopId,financier,reference,discountDate,dueDate,invoiceIds:[],loanAmount,charges,bankAccountId,loanAccountId,chargesAccountId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/cancel ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/cancel/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/disburse
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/disburse`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/disburse/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/disburse/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/settle
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/settle ()({settledDate,accountId,interest,interestAccountId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/settle/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/invoice-discountings/id/settle/ ()({settledDate,accountId,interest,interestAccountId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries ()({entryType,postingDate,reference,remarks,lines:[{accountId,debit,credit,shopId,costCenterId,partyType,partyId,remarks}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries ()({entryType,postingDate,reference,remarks,lines:[{accountId,debit,credit,shopId,costCenterId,partyType,partyId,remarks}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/ ()({entryType,postingDate,reference,remarks,lines:[{accountId,debit,credit,shopId,costCenterId,partyType,partyId,remarks}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/id/cancel ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/id/cancel/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/id/submit
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/id/submit ()({approverId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/id/submit/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/id/submit/ ()({approverId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/late-fees
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/late-fees ()({invoiceIds:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/late-fees
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/late-fees ()({invoiceIds:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/late-fees/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/late-fees/ ()({invoiceIds:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/modes-of-payment
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/modes-of-payment ()({name,type,accountId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/modes-of-payment/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/modes-of-payment/ ()({name,type,accountId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/monthly-distributions
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/monthly-distributions ()({name,description,months:[{month,percent}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/monthly-distributions/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/monthly-distributions/ ()({name,description,months:[{month,percent}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-balances/close-temporary
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-balances/close-temporary ()({equityAccountId,postingDate})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-balances/close-temporary/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-balances/close-temporary/ ()({equityAccountId,postingDate})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-balances/drafts
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-balances/drafts ()({sections:[],postingDate})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-balances/drafts/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-balances/drafts/ ()({sections:[],postingDate})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-balances/unit-cost
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-balances/unit-cost ()({shopId,productId,unitCost})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-balances/unit-cost/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-balances/unit-cost/ ()({shopId,productId,unitCost})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-invoices
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-invoices ()({kind,rows:[{shop,party,number,date,dueDate,amount,remarks}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-invoices
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-invoices ()({kind,rows:[{shop,party,number,date,dueDate,amount,remarks}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-invoices/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-invoices/ ()({kind,rows:[{shop,party,number,date,dueDate,amount,remarks}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-invoices/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-invoices/preview ()({kind,rows:[{shop,party,number,date,dueDate,amount,remarks}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-invoices/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-invoices/preview ()({kind,rows:[{shop,party,number,date,dueDate,amount,remarks}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/opening-invoices/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/opening-invoices/preview/ ()({kind,rows:[{shop,party,number,date,dueDate,amount,remarks}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries ()({paymentType,partyId,shopId,postingDate,method,accountId,amount,tdsSectionId,skipTds,tdsBase,reference,remarks,allocations:[{documentType,documentId,amount}],approverId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries ()({paymentType,partyId,shopId,postingDate,method,accountId,amount,tdsSectionId,skipTds,tdsBase,reference,remarks,allocations:[{documentType,documentId,amount}],approverId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/ ()({paymentType,partyId,shopId,postingDate,method,accountId,amount,tdsSectionId,skipTds,tdsBase,reference,remarks,allocations:[{documentType,documentId,amount}],approverId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations ()({allocations:[{documentType,documentId,amount}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations/ ()({allocations:[{documentType,documentId,amount}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations/allocationId/unreconcile
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations/allocationId/unreconcile ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations/allocationId/unreconcile/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/allocations/allocationId/unreconcile/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/cancel ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-entries/id/cancel/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders ()({shopId,postingDate,method,accountId,remarks,lines:[{supplierBillId,amount}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders ()({shopId,postingDate,method,accountId,remarks,lines:[{supplierBillId,amount}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders/ ()({shopId,postingDate,method,accountId,remarks,lines:[{supplierBillId,amount}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders/id/cancel`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders/id/cancel/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders/id/submit
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders/id/submit ()({approverId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-orders/id/submit/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-orders/id/submit/ ()({approverId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-requests
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-requests ()({invoiceId,amount,recipient,message})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-requests/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-requests/ ()({invoiceId,amount,recipient,message})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-requests/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-requests/id/cancel`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-requests/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-requests/id/cancel/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms ()({name,isActive,items:[{description,portionPercent,dueBasis,creditDays}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms ()({name,isActive,items:[{description,portionPercent,dueBasis,creditDays}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/ ()({name,isActive,items:[{description,portionPercent,dueBasis,creditDays}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/defaults
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/defaults`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/defaults/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/defaults/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/id/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/id/preview ()({documentDate,amount})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/id/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/id/preview/ ()({documentDate,amount})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/periods/lock-through
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/periods/lock-through ()({periodId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/periods/lock-through/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/periods/lock-through/ ()({periodId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals ()({name,entryType,reference,remarks,frequency,startDate,endDate,repeatOnLastDay,postAutomatically,approverId,lines:[{accountId,debit,credit,shopId,costCenterId,partyType,partyId,remarks}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals ()({name,entryType,reference,remarks,frequency,startDate,endDate,repeatOnLastDay,postAutomatically,approverId,lines:[{accountId,debit,credit,shopId,costCenterId,partyType,partyId,remarks}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/ ()({name,entryType,reference,remarks,frequency,startDate,endDate,repeatOnLastDay,postAutomatically,approverId,lines:[{accountId,debit,credit,shopId,costCenterId,partyType,partyId,remarks}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/end
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/end`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/end/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/end/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/pause
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/pause`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/pause/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/pause/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/resume
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/resume`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/resume/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/id/resume/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/run
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/run`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/run/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/run/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/runs/runId/retry
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/runs/runId/retry`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/recurring-journals/runs/runId/retry/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/recurring-journals/runs/runId/retry/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reposts
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reposts ()({documentType,documentId,number,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/reposts/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/reposts/ ()({documentType,documentId,number,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/setup
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/setup ()({chartTemplate,fiscalYearStartMonth})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/setup/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/setup/ ()({chartTemplate,fiscalYearStartMonth})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-transfers
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-transfers ()({kind,transferDate,shareTypeId,fromShareholderId,toShareholderId,shares,pricePerShare,certificateNumber,distinctiveFrom,distinctiveTo,accountId,premiumAccountId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-transfers
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-transfers ()({kind,transferDate,shareTypeId,fromShareholderId,toShareholderId,shares,pricePerShare,certificateNumber,distinctiveFrom,distinctiveTo,accountId,premiumAccountId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-transfers/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-transfers/ ()({kind,transferDate,shareTypeId,fromShareholderId,toShareholderId,shares,pricePerShare,certificateNumber,distinctiveFrom,distinctiveTo,accountId,premiumAccountId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-transfers/id/reverse
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-transfers/id/reverse ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-transfers/id/reverse/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-transfers/id/reverse/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-types
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-types ()({name,shareClass,faceValue,authorisedShares,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/share-types/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/share-types/ ()({name,shareClass,faceValue,authorisedShares,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/shareholders
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/shareholders ()({name,folioNumber,kind,pan,email,phone,address,remarks,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/shareholders
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/shareholders ()({name,folioNumber,kind,pan,email,phone,address,remarks,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/shareholders/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/shareholders/ ()({name,folioNumber,kind,pan,email,phone,address,remarks,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-runs
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-runs ()({from,to,shopId,includeZero})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-runs
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-runs ()({from,to,shopId,includeZero})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-runs/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-runs/ ()({from,to,shopId,includeZero})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates ()({name,description,basis,rows:[{kind,label,code,accountIds:[],accountTypes:[],creditPositive,formula,isPercent,bold,indent,hidden}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates ()({name,description,basis,rows:[{kind,label,code,accountIds:[],accountTypes:[],creditPositive,formula,isPercent,bold,indent,hidden}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/ ()({name,description,basis,rows:[{kind,label,code,accountIds:[],accountTypes:[],creditPositive,formula,isPercent,bold,indent,hidden}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/sample
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/sample`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/statement-templates/sample/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/statement-templates/sample/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions ()({customerId,startDate,endDate,billInAdvance,spreadRevenue,paymentTermsTemplateId,remarks,items:[{planId,description,quantity,unitPrice}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions ()({customerId,startDate,endDate,billInAdvance,spreadRevenue,paymentTermsTemplateId,remarks,items:[{planId,description,quantity,unitPrice}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/ ()({customerId,startDate,endDate,billInAdvance,spreadRevenue,paymentTermsTemplateId,remarks,items:[{planId,description,quantity,unitPrice}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/cancel ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/cancel/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/pause
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/pause`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/pause/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/pause/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/resume
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/resume`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/resume/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/id/resume/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/periods/periodId/retry
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/periods/periodId/retry`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/periods/periodId/retry/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/periods/periodId/retry/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/run
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/run`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/subscriptions/run/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/subscriptions/run/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/categories
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/categories ()({name,description})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/categories/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/categories/ ()({name,description})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes ()({code,description,itemTaxTemplateId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/ ()({code,description,itemTaxTemplateId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/import-from-products
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/import-from-products`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/import-from-products/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/hsn-codes/import-from-products/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/item-tax-templates
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/item-tax-templates ()({name,gstRate,cessRate,cessPerUnit})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/item-tax-templates/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/item-tax-templates/ ()({name,gstRate,cessRate,cessPerUnit})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/luts
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/luts ()({referenceNumber,validFrom,validTo,gstin,financialYear})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/luts
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/luts ()({referenceNumber,validFrom,validTo,gstin,financialYear})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/luts/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/luts/ ()({referenceNumber,validFrom,validTo,gstin,financialYear})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/preview ()({kind,shopId,partyId,partyGstin,partyStateCode,lines:[{productId,hsnCode,description,quantity,unitPrice,discountAmount,gstRate}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/preview ()({kind,shopId,partyId,partyGstin,partyStateCode,lines:[{productId,hsnCode,description,quantity,unitPrice,discountAmount,gstRate}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/preview/ ()({kind,shopId,partyId,partyGstin,partyStateCode,lines:[{productId,hsnCode,description,quantity,unitPrice,discountAmount,gstRate}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/registrations
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/registrations ()({gstin,legalName,tradeName,registrationType,address,location,pincode,isDefault})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/registrations
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/registrations ()({gstin,legalName,tradeName,registrationType,address,location,pincode,isDefault})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/registrations/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/registrations/ ()({gstin,legalName,tradeName,registrationType,address,location,pincode,isDefault})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/rules
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/rules ()({kind,priority,supply,partyRegistered,gstRegistrationId,partyStateCode,taxCategoryId,taxTemplateId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/rules
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/rules ()({kind,priority,supply,partyRegistered,gstRegistrationId,partyStateCode,taxCategoryId,taxTemplateId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/rules/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/rules/ ()({kind,priority,supply,partyRegistered,gstRegistrationId,partyStateCode,taxCategoryId,taxTemplateId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/seed-defaults
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/seed-defaults`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/seed-defaults/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/seed-defaults/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/templates
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/templates ()({name,kind,taxCategoryId,components:[{component,accountId}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/templates
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/templates ()({name,kind,taxCategoryId,components:[{component,accountId}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tax/templates/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tax/templates/ ()({name,kind,taxCategoryId,components:[{component,accountId}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/certificates
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/certificates ()({supplierId,sectionId,certificateNumber,rate,limitAmount,validFrom,validTo})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/certificates
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/certificates ()({supplierId,sectionId,certificateNumber,rate,limitAmount,validFrom,validTo})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/certificates/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/certificates/ ()({supplierId,sectionId,certificateNumber,rate,limitAmount,validFrom,validTo})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans ()({shopId,sectionId,minorHead,assessmentYear,bsrCode,challanSerial,depositDate,tds,surcharge,cess,interest,fee,other,bankAccountId,expenseAccountId,remarks,quarter,supplierBillIds:[],paymentEntryIds:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans ()({shopId,sectionId,minorHead,assessmentYear,bsrCode,challanSerial,depositDate,tds,surcharge,cess,interest,fee,other,bankAccountId,expenseAccountId,remarks,quarter,supplierBillIds:[],paymentEntryIds:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/ ()({shopId,sectionId,minorHead,assessmentYear,bsrCode,challanSerial,depositDate,tds,surcharge,cess,interest,fee,other,bankAccountId,expenseAccountId,remarks,quarter,supplierBillIds:[],paymentEntryIds:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/allocations
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/allocations ()({supplierBillIds:[],paymentEntryIds:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/allocations/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/allocations/ ()({supplierBillIds:[],paymentEntryIds:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/void
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/void ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/void/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/challans/id/void/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/preview ()({supplierId,sectionId,base,date,kind})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/preview ()({supplierId,sectionId,base,date,kind})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/preview/ ()({supplierId,sectionId,base,date,kind})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/sections
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/sections ()({code,name,rateIndividual,rateOther,rateNoPan,singleThreshold,annualThreshold,onExcessOnly,accountId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/sections
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/sections ()({code,name,rateIndividual,rateOther,rateNoPan,singleThreshold,annualThreshold,onExcessOnly,accountId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/sections/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/sections/ ()({code,name,rateIndividual,rateOther,rateNoPan,singleThreshold,annualThreshold,onExcessOnly,accountId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/seed-defaults
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/seed-defaults`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/seed-defaults/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/seed-defaults/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/settings/prompt
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/settings/prompt ()({body})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/settings/prompt/
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/settings/prompt/ ()({body})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/generate
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/generate`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/generate/
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/link/generate/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/webhook
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/webhook`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/webhook/
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/webhook/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts/id/read
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts/id/read`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts/id/read/
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts/id/read/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts/retention-run
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts/retention-run`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts/retention-run/
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts/retention-run/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts/run-checks
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts/run-checks`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts/run-checks/
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts/run-checks/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/keys
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/keys ()({name,permissions:[],expiresAt})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/keys
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/keys ()({name,permissions:[],expiresAt})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/keys/
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/keys/ ()({name,permissions:[],expiresAt})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/keys/id/revoke
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/keys/id/revoke`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/keys/id/revoke/
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/keys/id/revoke/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks ()({url,events:[],description})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks ()({url,events:[],description})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/ ()({url,events:[],description})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/deliveries/deliveryId/retry
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/deliveries/deliveryId/retry`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/deliveries/deliveryId/retry/
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/deliveries/deliveryId/retry/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/id/rotate-secret
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/id/rotate-secret`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/id/rotate-secret/
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/id/rotate-secret/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/id/test
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/id/test`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/api-access/webhooks/id/test/
  * Node Name: `http://127.0.0.1:3000/api/v1/api-access/webhooks/id/test/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals ()({approvalType,referenceId,assignedTo,documentNumber,amount,description,requiredAt})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals ()({approvalType,referenceId,assignedTo,documentNumber,amount,description,requiredAt})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/ ()({approvalType,referenceId,assignedTo,documentNumber,amount,description,requiredAt})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/approvalId/approve
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/approvalId/approve ()({comment})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/approvalId/approve/
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/approvalId/approve/ ()({comment})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/approvalId/check-escalation
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/approvalId/check-escalation`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/approvalId/check-escalation/
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/approvalId/check-escalation/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/approvalId/comments
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/approvalId/comments ()({comment})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/approvalId/comments/
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/approvalId/comments/ ()({comment})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/approvalId/escalate
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/approvalId/escalate`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/approvalId/escalate/
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/approvalId/escalate/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/approvalId/reject
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/approvalId/reject ()({rejectionReason,comment})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/approvals/approvalId/reject/
  * Node Name: `http://127.0.0.1:3000/api/v1/approvals/approvalId/reject/ ()({rejectionReason,comment})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/chat
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/chat ()({message,history:[{role,text,sig}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/chat
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/chat ()({message,history:[{role,text,sig}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/chat/
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/chat/ ()({message,history:[{role,text,sig}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/drafts/id/approve
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/drafts/id/approve`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/drafts/id/approve/
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/drafts/id/approve/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/drafts/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/drafts/id/cancel`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/drafts/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/drafts/id/cancel/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/files
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/files ()(multipart:message)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/files
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/files ()(multipart:message)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/assistant/files/
  * Node Name: `http://127.0.0.1:3000/api/v1/assistant/files/ ()(multipart:message)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/google/link/start
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/google/link/start`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/google/link/start/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/google/link/start/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/invite/accept
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/invite/accept ()({password})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/invite/accept
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/invite/accept ()({password})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/invite/accept/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/invite/accept/ ()({password})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/invite/join
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/invite/join ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/invite/join/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/invite/join/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/login
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/login ()({email,password,companyCode,deviceName})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/login
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/login ()({email,password,companyCode,deviceName})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/login
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/login ()({email,password,companyCode,deviceName})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/login/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/login/ ()({email,password,companyCode,deviceName})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/logout
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/logout`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/logout/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/logout/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/login/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/login/verify ()({challengeToken,code,backupCode,rememberDevice})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/login/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/login/verify ()({challengeToken,code,backupCode,rememberDevice})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/login/verify/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/login/verify/ ()({challengeToken,code,backupCode,rememberDevice})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings/backup-codes/regenerate
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings/backup-codes/regenerate ()({code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings/backup-codes/regenerate/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings/backup-codes/regenerate/ ()({code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings/disable
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings/disable ()({code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings/disable/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings/disable/ ()({code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings/enroll/start
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings/enroll/start`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings/enroll/start/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings/enroll/start/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings/enroll/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings/enroll/verify ()({token,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mfa/settings/enroll/verify/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mfa/settings/enroll/verify/ ()({token,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/google/confirm-signup
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/google/confirm-signup ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/google/confirm-signup/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/google/confirm-signup/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/google/exchange
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/google/exchange ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/google/exchange/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/google/exchange/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/google/link
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/google/link ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/google/link/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/google/link/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/google/link/start
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/google/link/start ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/google/link/start/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/google/link/start/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/google/start
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/google/start ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/google/start/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/google/start/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/invite/accept
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/invite/accept ()({password})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/invite/accept
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/invite/accept ()({password})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/invite/accept/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/invite/accept/ ()({password})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/invite/join
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/invite/join ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/invite/join/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/invite/join/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/login
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/login ()({email,password,companyCode,deviceName})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/login
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/login ()({email,password,companyCode,deviceName})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/login
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/login ()({email,password,companyCode,deviceName})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/login/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/login/ ()({email,password,companyCode,deviceName})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/logout
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/logout ()({refreshToken})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/logout/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/logout/ ()({refreshToken})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/mfa/login/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/mfa/login/verify ()({challengeToken,code,backupCode,rememberDevice})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/mfa/login/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/mfa/login/verify ()({challengeToken,code,backupCode,rememberDevice})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/mfa/login/verify/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/mfa/login/verify/ ()({challengeToken,code,backupCode,rememberDevice})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/phone/email/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/phone/email/verify ()({ticket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/phone/email/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/phone/email/verify ()({ticket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/phone/email/verify/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/phone/email/verify/ ()({ticket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/phone/start
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/phone/start ()({phone})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/phone/start
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/phone/start ()({phone})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/phone/start/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/phone/start/ ()({phone})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/phone/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/phone/verify ()({ticket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/phone/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/phone/verify ()({ticket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/phone/verify/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/phone/verify/ ()({ticket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/refresh
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/refresh ()({refreshToken,idleMs})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/refresh
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/refresh ()({refreshToken,idleMs})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/refresh/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/refresh/ ()({refreshToken,idleMs})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/sessions/sign-out-everywhere
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/sessions/sign-out-everywhere ()({refreshToken})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/sessions/sign-out-everywhere
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/sessions/sign-out-everywhere ()({refreshToken})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/sessions/sign-out-everywhere/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/sessions/sign-out-everywhere/ ()({refreshToken})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/email/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/email/verify ()({ticket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/email/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/email/verify ()({ticket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/email/verify/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/email/verify/ ()({ticket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone/start
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone/start ()({ticket,phone})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone/start
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone/start ()({ticket,phone})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone/start/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone/start/ ()({ticket,phone})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone/verify ()({ticket,phoneTicket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone/verify ()({ticket,phoneTicket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone/verify/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/phone/verify/ ()({ticket,phoneTicket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/start
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/start ()({name,email,agreedToTerms,marketingOptIn})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/start
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/start ()({name,email,agreedToTerms,marketingOptIn})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/signup/start/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/signup/start/ ()({name,email,agreedToTerms,marketingOptIn})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/workspaces/switch
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/workspaces/switch ()({companyId,refreshToken})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/workspaces/switch
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/workspaces/switch ()({companyId,refreshToken})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/workspaces/switch/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/workspaces/switch/ ()({companyId,refreshToken})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/cancel`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/cancel/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/claim
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/claim`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/claim/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/claim/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/confirm-signup
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/confirm-signup`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/confirm-signup/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/confirm-signup/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/finish
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/finish`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/finish/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/finish/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/intent
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/intent ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/intent/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/intent/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/link
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/link ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/link/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/link/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/one-tap
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/one-tap ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/one-tap/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/one-tap/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/link/complete
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/link/complete ()({token,newPassword,turnstileToken})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/link/complete
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/link/complete ()({token,newPassword,turnstileToken})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/link/complete/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/link/complete/ ()({token,newPassword,turnstileToken})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/otp/complete
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/otp/complete ()({email,otp,newPassword,turnstileToken})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/otp/complete
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/otp/complete ()({email,otp,newPassword,turnstileToken})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/otp/complete/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/otp/complete/ ()({email,otp,newPassword,turnstileToken})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/request
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/request ()({email,method})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/request
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/request ()({email,method})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/refresh
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/refresh`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/refresh/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/refresh/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `403`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/users/id/sessions/revoke-all
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/users/id/sessions/revoke-all`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/users/id/sessions/revoke-all/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/users/id/sessions/revoke-all/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/workspaces/switch
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/workspaces/switch ()({companyId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/workspaces/switch
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/workspaces/switch ()({companyId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/workspaces/switch/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/workspaces/switch/ ()({companyId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/artifacts/upload
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/artifacts/upload`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/artifacts/upload/
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/artifacts/upload/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/jobs
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/jobs`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/jobs/
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/jobs/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/restore/apply
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/restore/apply`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/restore/apply/
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/restore/apply/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/restore/dry-run
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/restore/dry-run`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/restore/dry-run/
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/restore/dry-run/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/mark-invalid
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/mark-invalid ()({code,action,shopId,source})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/mark-invalid/
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/mark-invalid/ ()({code,action,shopId,source})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/products/productId
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/products/productId ()({barcodeValue,barcodeType,isPrimary,supplierId,uomId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/products/productId/
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/products/productId/ ()({barcodeValue,barcodeType,isPrimary,supplierId,uomId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/products/productId/generate
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/products/productId/generate ()({uomId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/barcodes/products/productId/generate/
  * Node Name: `http://127.0.0.1:3000/api/v1/barcodes/products/productId/generate/ ()({uomId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/marketing-opt-out
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/marketing-opt-out`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/marketing-opt-out/
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/marketing-opt-out/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/upgrade
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/upgrade ()({razorpay_order_id,razorpay_payment_id,razorpay_signature})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/upgrade-order
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/upgrade-order ()({plan,billing})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/upgrade-order/
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/upgrade-order/ ()({plan,billing})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/upgrade/
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/upgrade/ ()({razorpay_order_id,razorpay_payment_id,razorpay_signature})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/verify-payment
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/verify-payment ()({razorpay_order_id,razorpay_payment_id,razorpay_signature})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/verify-payment/
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/verify-payment/ ()({razorpay_order_id,razorpay_payment_id,razorpay_signature})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/webhooks/razorpay
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/webhooks/razorpay`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/billing/webhooks/razorpay/
  * Node Name: `http://127.0.0.1:3000/api/v1/billing/webhooks/razorpay/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/companies
  * Node Name: `http://127.0.0.1:3000/api/v1/companies ()({companyCode,companyName,address,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/companies/
  * Node Name: `http://127.0.0.1:3000/api/v1/companies/ ()({companyCode,companyName,address,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/contracts
  * Node Name: `http://127.0.0.1:3000/api/v1/contracts ()({shopId,supplierId,rfqId,title,paymentTerms,startDate,endDate,notes,items:[{productId,description,quantity,uom,unitPrice}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/contracts
  * Node Name: `http://127.0.0.1:3000/api/v1/contracts ()({shopId,supplierId,rfqId,title,paymentTerms,startDate,endDate,notes,items:[{productId,description,quantity,uom,unitPrice}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/contracts/
  * Node Name: `http://127.0.0.1:3000/api/v1/contracts/ ()({shopId,supplierId,rfqId,title,paymentTerms,startDate,endDate,notes,items:[{productId,description,quantity,uom,unitPrice}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/contracts/id/activate
  * Node Name: `http://127.0.0.1:3000/api/v1/contracts/id/activate`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/contracts/id/activate/
  * Node Name: `http://127.0.0.1:3000/api/v1/contracts/id/activate/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/contracts/id/terminate
  * Node Name: `http://127.0.0.1:3000/api/v1/contracts/id/terminate`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/contracts/id/terminate/
  * Node Name: `http://127.0.0.1:3000/api/v1/contracts/id/terminate/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes ()({customerId,shopId,invoiceId,creditDate,reason,remarks,items:[{productId,description,quantity,uom,unitPrice,isFree,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,serviceStartDate,serviceEndDate}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes ()({customerId,shopId,invoiceId,creditDate,reason,remarks,items:[{productId,description,quantity,uom,unitPrice,isFree,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,serviceStartDate,serviceEndDate}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes/
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes/ ()({customerId,shopId,invoiceId,creditDate,reason,remarks,items:[{productId,description,quantity,uom,unitPrice,isFree,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,serviceStartDate,serviceEndDate}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes/id/void
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes/id/void ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes/id/void/
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes/id/void/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes/preview ()({customerId,shopId,invoiceId,creditDate,reason,remarks,items:[{productId,description,quantity,uom,unitPrice,isFree,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,serviceStartDate,serviceEndDate}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes/preview ()({customerId,shopId,invoiceId,creditDate,reason,remarks,items:[{productId,description,quantity,uom,unitPrice,isFree,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,serviceStartDate,serviceEndDate}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/credit-notes/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/credit-notes/preview/ ()({customerId,shopId,invoiceId,creditDate,reason,remarks,items:[{productId,description,quantity,uom,unitPrice,isFree,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,serviceStartDate,serviceEndDate}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/customer-groups
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/customer-groups ()({name,parentId,isGroup,isActive,isDefault})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/customer-groups/
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/customer-groups/ ()({name,parentId,isGroup,isActive,isDefault})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/sales-persons
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/sales-persons ()({name,parentId,isGroup,isActive,userId,commissionRate})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/sales-persons/
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/sales-persons/ ()({name,parentId,isGroup,isActive,userId,commissionRate})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/territories
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/territories ()({name,parentId,isGroup,isActive,isDefault})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/crm/territories/
  * Node Name: `http://127.0.0.1:3000/api/v1/crm/territories/ ()({name,parentId,isGroup,isActive,isDefault})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers
  * Node Name: `http://127.0.0.1:3000/api/v1/customers ()({customFields:{},customerCode,customerName,email,phone,taxId,pan,street,city,state,postalCode,country,shippingAddress,creditLimit,paymentTerms,shopId,customerGroupId,territoryId,salesPersonId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers
  * Node Name: `http://127.0.0.1:3000/api/v1/customers ()({customFields:{},customerCode,customerName,email,phone,taxId,pan,street,city,state,postalCode,country,shippingAddress,creditLimit,paymentTerms,shopId,customerGroupId,territoryId,salesPersonId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/ ()({customFields:{},customerCode,customerName,email,phone,taxId,pan,street,city,state,postalCode,country,shippingAddress,creditLimit,paymentTerms,shopId,customerGroupId,territoryId,salesPersonId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id/addresses
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id/addresses ()({"label":"Warehouse","isBilling":true,"isShipping":true,"isDefaultShipping":true,"line1":"John Doe","line2":"John Doe","city":East Romaineburgh,"state":Oklahoma,"postalCode":"John Doe","country":"John Doe","gstin":"John Doe","phone":9999999999,"isActive":true})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id/addresses/
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id/addresses/ ()({"label":"Warehouse","isBilling":true,"isShipping":true,"isDefaultShipping":true,"line1":"John Doe","line2":"John Doe","city":East Romaineburgh,"state":Oklahoma,"postalCode":"John Doe","country":"John Doe","gstin":"John Doe","phone":9999999999,"isActive":true})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id/contacts
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id/contacts ()({"name":"ZAP","designation":"Purchase manager","email":zaproxy@example.com,"phone":9999999999,"isPrimary":true,"isActive":true})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id/contacts/
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id/contacts/ ()({"name":"ZAP","designation":"Purchase manager","email":zaproxy@example.com,"phone":9999999999,"isPrimary":true,"isActive":true})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock ()({damageDate,shopId,productId,damagedQuantity,reason,remarks,serialNumbers:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock ()({damageDate,shopId,productId,damagedQuantity,reason,remarks,serialNumbers:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock/
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock/ ()({damageDate,shopId,productId,damagedQuantity,reason,remarks,serialNumbers:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock/id/post
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock/id/post`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/damaged-stock/id/post/
  * Node Name: `http://127.0.0.1:3000/api/v1/damaged-stock/id/post/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/events
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/events ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/events/
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/events/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/layout/publish
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/layout/publish`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/layout/publish/
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/layout/publish/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/layout/rollback%3Fversion=1.2
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/layout/rollback (version)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/layout/rollback/
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/layout/rollback/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes ()({salesOrderId,items:[{salesOrderItemId,quantity,serialNumbers:[]}],dnDate,notes,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes ()({salesOrderId,items:[{salesOrderItemId,quantity,serialNumbers:[]}],dnDate,notes,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes/
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes/ ()({salesOrderId,items:[{salesOrderItemId,quantity,serialNumbers:[]}],dnDate,notes,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes/id/cancel`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes/id/cancel/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes/id/post
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes/id/post`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/delivery-notes/id/post/
  * Node Name: `http://127.0.0.1:3000/api/v1/delivery-notes/id/post/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/register
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/register ()({deviceId,deviceName,platform,pushToken,appVersion,osVersion})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/register
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/register ()({deviceId,deviceName,platform,pushToken,appVersion,osVersion})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/devices/register/
  * Node Name: `http://127.0.0.1:3000/api/v1/devices/register/ ()({deviceId,deviceName,platform,pushToken,appVersion,osVersion})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/kind/preview/id
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/kind/preview/id`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/kind/preview/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/kind/preview/id/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/kind/publish%3FshopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/kind/publish (shopId)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/kind/publish/
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/kind/publish/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/kind/rollback%3FshopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/kind/rollback (shopId)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/kind/rollback/
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/kind/rollback/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills ()({shopId,invoiceId,salesOrderId,customerId,supplyType,subType,transactionType,documentType,documentNumber,documentDate,fromGstin,fromName,fromAddress1,fromAddress2,fromPlace,fromPincode,fromStateCode,toGstin,toName,toAddress1,toAddress2,toPlace,toPincode,toStateCode,transporterGstin,transporterName,transporterId,transportMode,transDocNumber,transDocDate,vehicleNumber,vehicleType,distanceKm,items:[{productId,productName,description,hsnCode,quantity,unit,taxableAmount,gstRate,cgst,sgst,igst,cess,total}],rem...)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills ()({shopId,invoiceId,salesOrderId,customerId,supplyType,subType,transactionType,documentType,documentNumber,documentDate,fromGstin,fromName,fromAddress1,fromAddress2,fromPlace,fromPincode,fromStateCode,toGstin,toName,toAddress1,toAddress2,toPlace,toPincode,toStateCode,transporterGstin,transporterName,transporterId,transportMode,transDocNumber,transDocDate,vehicleNumber,vehicleType,distanceKm,items:[{productId,productName,description,hsnCode,quantity,unit,taxableAmount,gstRate,cgst,sgst,igst,cess,total}],rem...)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/ ()({shopId,invoiceId,salesOrderId,customerId,supplyType,subType,transactionType,documentType,documentNumber,documentDate,fromGstin,fromName,fromAddress1,fromAddress2,fromPlace,fromPincode,fromStateCode,toGstin,toName,toAddress1,toAddress2,toPlace,toPincode,toStateCode,transporterGstin,transporterName,transporterId,transportMode,transDocNumber,transDocDate,vehicleNumber,vehicleType,distanceKm,items:[{productId,productName,description,hsnCode,quantity,unit,taxableAmount,gstRate,cgst,sgst,igst,cess,total}],rem...)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/from-delivery-note
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/from-delivery-note ()({deliveryNoteId,transportMode,transporterGstin,transporterName,transDocNumber,transDocDate,vehicleNumber,vehicleType,distanceKm,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/from-delivery-note
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/from-delivery-note ()({deliveryNoteId,transportMode,transporterGstin,transporterName,transDocNumber,transDocDate,vehicleNumber,vehicleType,distanceKm,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/from-delivery-note/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/from-delivery-note/ ()({deliveryNoteId,transportMode,transporterGstin,transporterName,transDocNumber,transDocDate,vehicleNumber,vehicleType,distanceKm,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/from-invoice
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/from-invoice ()({invoiceId,transportMode,transporterGstin,transporterName,transDocNumber,transDocDate,vehicleNumber,vehicleType,distanceKm,portAddress,portPlace,portPincode,portStateCode,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/from-invoice
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/from-invoice ()({invoiceId,transportMode,transporterGstin,transporterName,transDocNumber,transDocDate,vehicleNumber,vehicleType,distanceKm,portAddress,portPlace,portPincode,portStateCode,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/from-invoice/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/from-invoice/ ()({invoiceId,transportMode,transporterGstin,transporterName,transDocNumber,transDocDate,vehicleNumber,vehicleType,distanceKm,portAddress,portPlace,portPincode,portStateCode,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/cancel ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/cancel/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/generate
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/generate ()({ewayBillNumber,validUpto,generatedAt})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/generate/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/generate/ ()({ewayBillNumber,validUpto,generatedAt})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/portal/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/portal/cancel ()({reason,remark})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/portal/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/portal/cancel/ ()({reason,remark})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/portal/extend
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/portal/extend ()({remainingDistance,fromPlace,fromStateCode,fromPincode,reason,remark,consignmentStatus,transitType,vehicleNumber,transportMode,transDocNumber,transDocDate})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/portal/extend
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/portal/extend ()({remainingDistance,fromPlace,fromStateCode,fromPincode,reason,remark,consignmentStatus,transitType,vehicleNumber,transportMode,transDocNumber,transDocDate})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/portal/extend/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/portal/extend/ ()({remainingDistance,fromPlace,fromStateCode,fromPincode,reason,remark,consignmentStatus,transitType,vehicleNumber,transportMode,transDocNumber,transDocDate})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/portal/generate
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/portal/generate`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/eway-bills/id/portal/generate/
  * Node Name: `http://127.0.0.1:3000/api/v1/eway-bills/id/portal/generate/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records ()({data:{}})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/ ()({data:{}})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id/transitions
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id/transitions ()({revision,transition})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id/transitions/
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id/transitions/ ()({revision,transition})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms
  * Node Name: `http://127.0.0.1:3000/api/v1/forms`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms/
  * Node Name: `http://127.0.0.1:3000/api/v1/forms/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms/moduleKey/formKey/rollback
  * Node Name: `http://127.0.0.1:3000/api/v1/forms/moduleKey/formKey/rollback`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms/moduleKey/formKey/rollback/
  * Node Name: `http://127.0.0.1:3000/api/v1/forms/moduleKey/formKey/rollback/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms/validate
  * Node Name: `http://127.0.0.1:3000/api/v1/forms/validate`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/forms/validate/
  * Node Name: `http://127.0.0.1:3000/api/v1/forms/validate/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues ()({customFields:{},giDate,shopId,issueType,otherReason,issueReason,remarks,items:[{productId,quantity,uom,serialNumbers:[]}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues ()({customFields:{},giDate,shopId,issueType,otherReason,issueReason,remarks,items:[{productId,quantity,uom,serialNumbers:[]}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues/
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues/ ()({customFields:{},giDate,shopId,issueType,otherReason,issueReason,remarks,items:[{productId,quantity,uom,serialNumbers:[]}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues/id/post
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues/id/post`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-issues/id/post/
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-issues/id/post/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts ()({customFields:{},grDate,shopId,purchaseOrderId,receiptType,receiptSource,inwardShift,supplierName,supplierRef,remarks,items:[{productId,quantity,uom,purchaseRate,batchNumber,serialNumber,serialNumbers:[],expiryDate,storageLocationId}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts ()({customFields:{},grDate,shopId,purchaseOrderId,receiptType,receiptSource,inwardShift,supplierName,supplierRef,remarks,items:[{productId,quantity,uom,purchaseRate,batchNumber,serialNumber,serialNumbers:[],expiryDate,storageLocationId}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/ ()({customFields:{},grDate,shopId,purchaseOrderId,receiptType,receiptSource,inwardShift,supplierName,supplierRef,remarks,items:[{productId,quantity,uom,purchaseRate,batchNumber,serialNumber,serialNumbers:[],expiryDate,storageLocationId}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/id/post
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/id/post`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/id/post/
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/id/post/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/id/send%3Fresend=resend
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/id/send (resend)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/goods-receipts/id/send/
  * Node Name: `http://127.0.0.1:3000/api/v1/goods-receipts/id/send/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports
  * Node Name: `http://127.0.0.1:3000/api/v1/imports ()(multipart:domain,defaultShopId,effectiveDate,idempotencyKey)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports
  * Node Name: `http://127.0.0.1:3000/api/v1/imports ()(multipart:domain,defaultShopId,effectiveDate,idempotencyKey)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/ ()(multipart:domain,defaultShopId,effectiveDate,idempotencyKey)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/cancel`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/cancel/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/confirm
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/confirm ()({skipInvalidRows})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/confirm/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/confirm/ ()({skipInvalidRows})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/rollback
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/rollback ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/rollback
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/rollback ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/rollback/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/rollback/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/sheet
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/sheet ()({sheetName,headerRow})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/sheet/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/sheet/ ()({sheetName,headerRow})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/industry-templates
  * Node Name: `http://127.0.0.1:3000/api/v1/industry-templates`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/industry-templates/
  * Node Name: `http://127.0.0.1:3000/api/v1/industry-templates/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/industry-templates/key/install
  * Node Name: `http://127.0.0.1:3000/api/v1/industry-templates/key/install`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/industry-templates/key/install/
  * Node Name: `http://127.0.0.1:3000/api/v1/industry-templates/key/install/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/industry-templates/key/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/industry-templates/key/preview`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/industry-templates/key/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/industry-templates/key/preview/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/test
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/test`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/test/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/test/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/zoho-grant
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/zoho-grant ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/zoho-grant/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/zoho-grant/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/executions/id/retry
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/executions/id/retry`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/executions/id/retry/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/executions/id/retry/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/reset
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/reset ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/reset/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/reset/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/run
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/run`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/run/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/run/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/exceptions/id/acknowledge
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/exceptions/id/acknowledge`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/exceptions/id/acknowledge/
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/exceptions/id/acknowledge/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/exceptions/id/resolve
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/exceptions/id/resolve`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/exceptions/id/resolve/
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/exceptions/id/resolve/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/refresh
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/refresh`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-health/refresh/
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-health/refresh/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/id/block
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/id/block`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/id/block/
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/id/block/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/id/extend-expiry
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/id/extend-expiry`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/id/extend-expiry/
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/id/extend-expiry/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/id/scrap
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/id/scrap`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/id/scrap/
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/id/scrap/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/id/unblock
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/id/unblock`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/inventory-lots/id/unblock/
  * Node Name: `http://127.0.0.1:3000/api/v1/inventory-lots/id/unblock/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices ()({customFields:{},invoiceNumber,invoiceDate,salesOrderId,deliveryNoteId,currency,exchangeRate,customerId,shopId,totalValue,items:[{productId,description,quantity,uom,unitPrice,isFree,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,serviceStartDate,serviceEndDate}],dueDate,paymentTermsTemplateId,kind,againstInvoiceId,placeOfSupply,invoiceType,exportCountry,exportPortCode,shippingBillNumber,shippingBillDate,overrideCreditLimit,remarks,salesPersonId,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices ()({customFields:{},invoiceNumber,invoiceDate,salesOrderId,deliveryNoteId,currency,exchangeRate,customerId,shopId,totalValue,items:[{productId,description,quantity,uom,unitPrice,isFree,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,serviceStartDate,serviceEndDate}],dueDate,paymentTermsTemplateId,kind,againstInvoiceId,placeOfSupply,invoiceType,exportCountry,exportPortCode,shippingBillNumber,shippingBillDate,overrideCreditLimit,remarks,salesPersonId,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices/
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices/ ()({customFields:{},invoiceNumber,invoiceDate,salesOrderId,deliveryNoteId,currency,exchangeRate,customerId,shopId,totalValue,items:[{productId,description,quantity,uom,unitPrice,isFree,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,serviceStartDate,serviceEndDate}],dueDate,paymentTermsTemplateId,kind,againstInvoiceId,placeOfSupply,invoiceType,exportCountry,exportPortCode,shippingBillNumber,shippingBillDate,overrideCreditLimit,remarks,salesPersonId,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices/id/send%3Fresend=resend
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices/id/send (resend)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices/id/send/
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices/id/send/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices/id/void
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices/id/void ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices/id/void/
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices/id/void/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices/preview ()({customFields:{},invoiceNumber,invoiceDate,salesOrderId,deliveryNoteId,currency,exchangeRate,customerId,shopId,totalValue,items:[{productId,description,quantity,uom,unitPrice,isFree,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,serviceStartDate,serviceEndDate}],dueDate,paymentTermsTemplateId,kind,againstInvoiceId,placeOfSupply,invoiceType,exportCountry,exportPortCode,shippingBillNumber,shippingBillDate,overrideCreditLimit,remarks,salesPersonId,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices/preview ()({customFields:{},invoiceNumber,invoiceDate,salesOrderId,deliveryNoteId,currency,exchangeRate,customerId,shopId,totalValue,items:[{productId,description,quantity,uom,unitPrice,isFree,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,serviceStartDate,serviceEndDate}],dueDate,paymentTermsTemplateId,kind,againstInvoiceId,placeOfSupply,invoiceType,exportCountry,exportPortCode,shippingBillNumber,shippingBillDate,overrideCreditLimit,remarks,salesPersonId,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/invoices/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/invoices/preview/ ()({customFields:{},invoiceNumber,invoiceDate,salesOrderId,deliveryNoteId,currency,exchangeRate,customerId,shopId,totalValue,items:[{productId,description,quantity,uom,unitPrice,isFree,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,serviceStartDate,serviceEndDate}],dueDate,paymentTermsTemplateId,kind,againstInvoiceId,placeOfSupply,invoiceType,exportCountry,exportPortCode,shippingBillNumber,shippingBillDate,overrideCreditLimit,remarks,salesPersonId,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs ()({shopId,voucherDate,allocation,notes,receiptIds:[],charges:[{description,amount,accountId}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs ()({shopId,voucherDate,allocation,notes,receiptIds:[],charges:[{description,amount,accountId}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs/
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs/ ()({shopId,voucherDate,allocation,notes,receiptIds:[],charges:[{description,amount,accountId}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs/id/post
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs/id/post`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs/id/post/
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs/id/post/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests ()({shopId,purpose,requiredBy,notes,items:[{productId,quantity,notes}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests ()({shopId,purpose,requiredBy,notes,items:[{productId,quantity,notes}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/ ()({shopId,purpose,requiredBy,notes,items:[{productId,quantity,notes}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/id/cancel`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/id/cancel/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/id/purchase-order
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/id/purchase-order ()({supplier})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/id/purchase-order/
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/id/purchase-order/ ()({supplier})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/id/rfq
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/id/rfq`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/id/rfq/
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/id/rfq/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/id/submit
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/id/submit ()({approverId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/id/submit/
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/id/submit/ ()({approverId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/id/transfer
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/id/transfer ()({fromShopId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/id/transfer/
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/id/transfer/ ()({fromShopId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/reorder-check%3Fshop_id=shop_id
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/reorder-check (shop_id)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/reorder-check/
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/reorder-check/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/change/start
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/change/start ()({phone})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/change/start
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/change/start ()({phone})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/change/start/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/change/start/ ()({phone})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/change/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/change/verify ()({ticket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/change/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/change/verify ()({ticket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/change/verify/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/change/verify/ ()({ticket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/start
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/start ()({phone})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/start
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/start ()({phone})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/start/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/start/ ()({phone})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/verify ()({ticket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/verify ()({ticket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/phone/verify/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/phone/verify/ ()({ticket,code})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/step-up/challenge
  * Node Name: `http://127.0.0.1:3000/api/v1/me/step-up/challenge`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/step-up/challenge/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/step-up/challenge/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/step-up/code
  * Node Name: `http://127.0.0.1:3000/api/v1/me/step-up/code ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/step-up/code/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/step-up/code/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/step-up/email/start
  * Node Name: `http://127.0.0.1:3000/api/v1/me/step-up/email/start`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/step-up/email/start/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/step-up/email/start/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/step-up/key
  * Node Name: `http://127.0.0.1:3000/api/v1/me/step-up/key ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/step-up/key/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/step-up/key/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/step-up/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/me/step-up/verify ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/step-up/verify/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/step-up/verify/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications ()({title,message,type,priority,module,referenceType,referenceId,deepLink,actionUrl,userId,expiresAt})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications ()({title,message,type,priority,module,referenceType,referenceId,deepLink,actionUrl,userId,expiresAt})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/ ()({title,message,type,priority,module,referenceType,referenceId,deepLink,actionUrl,userId,expiresAt})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/preferences/userId/reset
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/preferences/userId/reset`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/preferences/userId/reset/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/preferences/userId/reset/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/preferences/userId/toggle-all
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/preferences/userId/toggle-all`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/preferences/userId/toggle-all/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/preferences/userId/toggle-all/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/complete
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/complete`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/complete/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/complete/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/config/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/config/preview`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/config/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/config/preview/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/config/publish
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/config/publish ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/config/publish/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/config/publish/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/tasks/key/skip
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/tasks/key/skip ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/tasks/key/skip/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/tasks/key/skip/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/templates/key/install
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/templates/key/install ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/templates/key/install/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/templates/key/install/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/verify`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/verify/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/verify/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/payments
  * Node Name: `http://127.0.0.1:3000/api/v1/payments ()({exchangeRate,receiptNumber,receiptDate,invoiceId,amount,method,reference,remarks,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/payments
  * Node Name: `http://127.0.0.1:3000/api/v1/payments ()({exchangeRate,receiptNumber,receiptDate,invoiceId,amount,method,reference,remarks,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/payments/
  * Node Name: `http://127.0.0.1:3000/api/v1/payments/ ()({exchangeRate,receiptNumber,receiptDate,invoiceId,amount,method,reference,remarks,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/payments/id/send%3Fresend=resend
  * Node Name: `http://127.0.0.1:3000/api/v1/payments/id/send (resend)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/payments/id/send/
  * Node Name: `http://127.0.0.1:3000/api/v1/payments/id/send/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/notifications/id/read
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/notifications/id/read`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/notifications/id/read/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/notifications/id/read/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/notifications/read-all
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/notifications/read-all`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/notifications/read-all/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/notifications/read-all/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/subscriptions/backfill-invoices
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/subscriptions/backfill-invoices`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/subscriptions/backfill-invoices/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/subscriptions/backfill-invoices/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts/id/acknowledge
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts/id/acknowledge`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts/id/acknowledge/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alerts/id/acknowledge/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id/archive
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id/archive`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id/archive/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id/archive/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id/restore
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id/restore`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id/restore/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/custom-fields/id/restore/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/import
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/import`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/import/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/import/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/preview`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/preview/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/publish
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/publish ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/publish/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/publish/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/rollback
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/rollback ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/rollback/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/versions/1.2/rollback/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/clone
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/clone`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/clone/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/clone/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/disable
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/disable`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/disable/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/disable/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/enable
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/enable`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/enable/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/enable/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/workspace-mail/companyId/pause
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/workspace-mail/companyId/pause`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/workspace-mail/companyId/pause/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/workspace-mail/companyId/pause/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/workspace-mail/companyId/resume
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/workspace-mail/companyId/resume`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/workspace-mail/companyId/resume/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/workspace-mail/companyId/resume/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/profiles
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/profiles ()({name,shopId,priceListId,paymentMethods:[],defaultCustomerId,receiptFormat,receiptFooter,isDefault,isActive,requiresShift})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/profiles
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/profiles ()({name,shopId,priceListId,paymentMethods:[],defaultCustomerId,receiptFormat,receiptFooter,isDefault,isActive,requiresShift})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/profiles/
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/profiles/ ()({name,shopId,priceListId,paymentMethods:[],defaultCustomerId,receiptFormat,receiptFooter,isDefault,isActive,requiresShift})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/sales
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/sales ()({shopId,posProfileId,customerId,lines:[{productId,quantity,discountAmount,uom,isFree,serialNumbers:[]}],payments:[{method,amount,reference}],remarks,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/sales
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/sales ()({shopId,posProfileId,customerId,lines:[{productId,quantity,discountAmount,uom,isFree,serialNumbers:[]}],payments:[{method,amount,reference}],remarks,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/sales/
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/sales/ ()({shopId,posProfileId,customerId,lines:[{productId,quantity,discountAmount,uom,isFree,serialNumbers:[]}],payments:[{method,amount,reference}],remarks,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/sales/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/sales/preview ()({shopId,posProfileId,customerId,lines:[{productId,quantity,discountAmount,uom,isFree,serialNumbers:[]}],remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/sales/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/sales/preview ()({shopId,posProfileId,customerId,lines:[{productId,quantity,discountAmount,uom,isFree,serialNumbers:[]}],remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/sales/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/sales/preview/ ()({shopId,posProfileId,customerId,lines:[{productId,quantity,discountAmount,uom,isFree,serialNumbers:[]}],remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/shifts
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/shifts ()({shopId,posProfileId,openingCash})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/shifts/
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/shifts/ ()({shopId,posProfileId,openingCash})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/shifts/id/close
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/shifts/id/close ()({actualCash,varianceReason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pos/shifts/id/close/
  * Node Name: `http://127.0.0.1:3000/api/v1/pos/shifts/id/close/ ()({actualCash,varianceReason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists ()({name,kind,currency,isDefault,shopId,customerId,customerGroupId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists ()({name,kind,currency,isDefault,shopId,customerId,customerGroupId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/ ()({name,kind,currency,isDefault,shopId,customerId,customerGroupId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/id/items
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/id/items ()({productId,uom,rate,validFrom,validUpto})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/id/items
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/id/items ()({productId,uom,rate,validFrom,validUpto})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/id/items/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/id/items/ ()({productId,uom,rate,validFrom,validUpto})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/resolve
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/resolve ()({kind,customerId,shopId,priceListId,date,lines:[{key,productId,quantity,uom,entryUom,factor}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/resolve
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/resolve ()({kind,customerId,shopId,priceListId,date,lines:[{key,productId,quantity,uom,entryUom,factor}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/resolve/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/resolve/ ()({kind,customerId,shopId,priceListId,date,lines:[{key,productId,quantity,uom,entryUom,factor}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/rules
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/rules ()({name,kind,isActive,priority,stackable,stopFurther,scope,productId,category,brand,customerId,customerGroupId,shopId,minQty,maxQty,minAmount,maxAmount,discountPercent,rate,freeQty,validFrom,validUpto})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/rules
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/rules ()({name,kind,isActive,priority,stackable,stopFurther,scope,productId,category,brand,customerId,customerGroupId,shopId,minQty,maxQty,minAmount,maxAmount,discountPercent,rate,freeQty,validFrom,validUpto})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/rules/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/rules/ ()({name,kind,isActive,priority,stackable,stopFurther,scope,productId,category,brand,customerId,customerGroupId,shopId,minQty,maxQty,minAmount,maxAmount,discountPercent,rate,freeQty,validFrom,validUpto})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes ()({name,values:[{value,code}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes/
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes/ ()({name,values:[{value,code}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes/id/values
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes/id/values ()({values:[{value,code}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/product-attributes/id/values/
  * Node Name: `http://127.0.0.1:3000/api/v1/product-attributes/id/values/ ()({values:[{value,code}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products
  * Node Name: `http://127.0.0.1:3000/api/v1/products ()({customFields:{},productCode,description,uom,category,hsnCode,materialGroup,drawingReference,brand,taxPreference,gstRate,purchasePrice,sellingPrice,mrp,expiryTracking,isSerialised,warrantyMonths,isActive,plants:[{id,shopId,storageLocationId,openingStock,batchNumber,expiryDate,minStockLevel,maxStockLevel,reorderQty,isActive}],specifications:[{label,value}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products
  * Node Name: `http://127.0.0.1:3000/api/v1/products ()({customFields:{},productCode,description,uom,category,hsnCode,materialGroup,drawingReference,brand,taxPreference,gstRate,purchasePrice,sellingPrice,mrp,expiryTracking,isSerialised,warrantyMonths,isActive,plants:[{id,shopId,storageLocationId,openingStock,batchNumber,expiryDate,minStockLevel,maxStockLevel,reorderQty,isActive}],specifications:[{label,value}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/ ()({customFields:{},productCode,description,uom,category,hsnCode,materialGroup,drawingReference,brand,taxPreference,gstRate,purchasePrice,sellingPrice,mrp,expiryTracking,isSerialised,warrantyMonths,isActive,plants:[{id,shopId,storageLocationId,openingStock,batchNumber,expiryDate,minStockLevel,maxStockLevel,reorderQty,isActive}],specifications:[{label,value}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/bulk-inventory
  * Node Name: `http://127.0.0.1:3000/api/v1/products/bulk-inventory ()({rows:[{productCode,shopNumber,storageLocationCode,minStock,maxStock,reorderQty}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/bulk-inventory
  * Node Name: `http://127.0.0.1:3000/api/v1/products/bulk-inventory ()({rows:[{productCode,shopNumber,storageLocationCode,minStock,maxStock,reorderQty}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/bulk-inventory/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/bulk-inventory/ ()({rows:[{productCode,shopNumber,storageLocationCode,minStock,maxStock,reorderQty}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/bulk-upsert
  * Node Name: `http://127.0.0.1:3000/api/v1/products/bulk-upsert ()({validateOnly,rows:[{productCode,shopNumber,storageLocationCode,description,category,uom,hsnCode,materialGroup,drawingReference,brand,taxPreference,purchasePrice,sellingPrice,openingStock,batchNumber,expiryDate,minStockLevel,maxStockLevel,reorderQty,isActive}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/bulk-upsert
  * Node Name: `http://127.0.0.1:3000/api/v1/products/bulk-upsert ()({validateOnly,rows:[{productCode,shopNumber,storageLocationCode,description,category,uom,hsnCode,materialGroup,drawingReference,brand,taxPreference,purchasePrice,sellingPrice,openingStock,batchNumber,expiryDate,minStockLevel,maxStockLevel,reorderQty,isActive}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/bulk-upsert/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/bulk-upsert/ ()({validateOnly,rows:[{productCode,shopNumber,storageLocationCode,description,category,uom,hsnCode,materialGroup,drawingReference,brand,taxPreference,purchasePrice,sellingPrice,openingStock,batchNumber,expiryDate,minStockLevel,maxStockLevel,reorderQty,isActive}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/gst-rates/apply-category-rules
  * Node Name: `http://127.0.0.1:3000/api/v1/products/gst-rates/apply-category-rules ()({dryRun})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/gst-rates/apply-category-rules/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/gst-rates/apply-category-rules/ ()({dryRun})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id/image
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id/image`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/id/image/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/id/image/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/productId/variants/generate
  * Node Name: `http://127.0.0.1:3000/api/v1/products/productId/variants/generate ()({attributes:[{attributeId,valueIds:[]}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/productId/variants/generate/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/productId/variants/generate/ ()({attributes:[{attributeId,valueIds:[]}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders ()({customFields:{},supplierId,materialRequestId,poNumber,poDate,shopId,contractId,rfqId,supplier,remarks,items:[{productId,lineDescription,lineCategory,rfqItemId,orderQty,rate,uom}],idempotencyKey,sendToSupplier,confirmOnSend})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders ()({customFields:{},supplierId,materialRequestId,poNumber,poDate,shopId,contractId,rfqId,supplier,remarks,items:[{productId,lineDescription,lineCategory,rfqItemId,orderQty,rate,uom}],idempotencyKey,sendToSupplier,confirmOnSend})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/ ()({customFields:{},supplierId,materialRequestId,poNumber,poDate,shopId,contractId,rfqId,supplier,remarks,items:[{productId,lineDescription,lineCategory,rfqItemId,orderQty,rate,uom}],idempotencyKey,sendToSupplier,confirmOnSend})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel/confirm
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel/confirm ()({reason,otp})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel/confirm/
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel/confirm/ ()({reason,otp})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel/request
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel/request ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel/request/
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/cancel/request/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/confirm
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/confirm`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/confirm/
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/confirm/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/send%3Fresend=resend
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/send (resend)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/purchase-orders/id/send/
  * Node Name: `http://127.0.0.1:3000/api/v1/purchase-orders/id/send/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token/accept
  * Node Name: `http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token/accept`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token/accept/
  * Node Name: `http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token/accept/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token/request-revision
  * Node Name: `http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token/request-revision ()({requestedTotal,note})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token/request-revision
  * Node Name: `http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token/request-revision ()({requestedTotal,note})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token/request-revision
  * Node Name: `http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token/request-revision ()({requestedTotal,note})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token/request-revision/
  * Node Name: `http://127.0.0.1:3000/api/v1/quotation-portal/quotes/token/request-revision/ ()({requestedTotal,note})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations ()({rfqId,supplierId,quoteDate,notes,items:[{rfqItemId,productId,description,quantity,uom,specifications,unitPrice}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations ()({rfqId,supplierId,quoteDate,notes,items:[{rfqItemId,productId,description,quantity,uom,specifications,unitPrice}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations/
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations/ ()({rfqId,supplierId,quoteDate,notes,items:[{rfqItemId,productId,description,quantity,uom,specifications,unitPrice}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations/id/accept-auto-link
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations/id/accept-auto-link ()({items:[{quotationItemId,rfqItemId,orderQty}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations/id/accept-auto-link/
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations/id/accept-auto-link/ ()({items:[{quotationItemId,rfqItemId,orderQty}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations/id/submit
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations/id/submit`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/quotations/id/submit/
  * Node Name: `http://127.0.0.1:3000/api/v1/quotations/id/submit/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/saved-filters
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/saved-filters ()({reportType,name,filterJson})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/reports/saved-filters/
  * Node Name: `http://127.0.0.1:3000/api/v1/reports/saved-filters/ ()({reportType,name,filterJson})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/credit-notes/id/apply
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/credit-notes/id/apply ()({invoiceId,amount})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/credit-notes/id/apply/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/credit-notes/id/apply/ ()({invoiceId,amount})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/customer
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/customer ()({shopId,returnDate,customerId,invoiceId,salesOrderId,reason,remarks,items:[{productId,quantity,uom,unitPrice,condition,serialNumbers:[]}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/customer
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/customer ()({shopId,returnDate,customerId,invoiceId,salesOrderId,reason,remarks,items:[{productId,quantity,uom,unitPrice,condition,serialNumbers:[]}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/customer/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/customer/ ()({shopId,returnDate,customerId,invoiceId,salesOrderId,reason,remarks,items:[{productId,quantity,uom,unitPrice,condition,serialNumbers:[]}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/customer/id/post
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/customer/id/post`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/customer/id/post/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/customer/id/post/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier ()({shopId,returnDate,goodsReceiptId,supplierRef,remarks,internalCcEmail,items:[{goodsReceiptItemId,returnQty,reasonCode,serialNumbers:[]}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier ()({shopId,returnDate,goodsReceiptId,supplierRef,remarks,internalCcEmail,items:[{goodsReceiptItemId,returnQty,reasonCode,serialNumbers:[]}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/ ()({shopId,returnDate,goodsReceiptId,supplierRef,remarks,internalCcEmail,items:[{goodsReceiptItemId,returnQty,reasonCode,serialNumbers:[]}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/acknowledge
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/acknowledge`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/acknowledge/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/acknowledge/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/cancel`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/cancel/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/images
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/images ()(multipart:file,returnItemId)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/images
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/images ()(multipart:rtobject,returnItemId)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/images/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/images/ ()(multipart:file,returnItemId)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/post
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/post`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/post/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/post/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/send%3Fresend=resend
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/send (resend)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/send/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/send/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/submit
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/submit`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/id/submit/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/id/submit/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/public/token/acknowledge
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/public/token/acknowledge`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/returns/supplier/public/token/acknowledge/
  * Node Name: `http://127.0.0.1:3000/api/v1/returns/supplier/public/token/acknowledge/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs ()({materialRequestId,shopId,rfqDate,deadline,title,notes,suppliers:[],items:[{productId,description,quantity,uom,specifications}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs ()({materialRequestId,shopId,rfqDate,deadline,title,notes,suppliers:[],items:[{productId,description,quantity,uom,specifications}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/ ()({materialRequestId,shopId,rfqDate,deadline,title,notes,suppliers:[],items:[{productId,description,quantity,uom,specifications}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id/close
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id/close`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id/close/
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id/close/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id/resend-invites
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id/resend-invites`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id/resend-invites/
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id/resend-invites/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id/send
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id/send`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/rfqs/id/send/
  * Node Name: `http://127.0.0.1:3000/api/v1/rfqs/id/send/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders ()({customFields:{},shopId,orderDate,expectedDate,customerId,salesPersonId,remarks,currency,fxRateUsed,gstSupplyType,placeOfSupply,items:[{productId,quantity,uom,unitPrice,discountAmount,taxRate,cgstRate,sgstRate,igstRate,cessRate,cessPerUnit,isFree}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders ()({customFields:{},shopId,orderDate,expectedDate,customerId,salesPersonId,remarks,currency,fxRateUsed,gstSupplyType,placeOfSupply,items:[{productId,quantity,uom,unitPrice,discountAmount,taxRate,cgstRate,sgstRate,igstRate,cessRate,cessPerUnit,isFree}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/ ()({customFields:{},shopId,orderDate,expectedDate,customerId,salesPersonId,remarks,currency,fxRateUsed,gstSupplyType,placeOfSupply,items:[{productId,quantity,uom,unitPrice,discountAmount,taxRate,cgstRate,sgstRate,igstRate,cessRate,cessPerUnit,isFree}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/cancel`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/cancel/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/close
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/close`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/close/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/close/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/confirm
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/confirm`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/confirm/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/confirm/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/fulfill
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/fulfill ()({lines:[{itemId,serialNumbers:[]}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/fulfill/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/fulfill/ ()({lines:[{itemId,serialNumbers:[]}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/items/itemId/fulfill
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/items/itemId/fulfill ()({quantity,serialNumbers:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/items/itemId/fulfill/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/items/itemId/fulfill/ ()({quantity,serialNumbers:[]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/send%3Fresend=resend
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/send (resend)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/id/send/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/id/send/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/preview ()({customFields:{},shopId,orderDate,expectedDate,customerId,salesPersonId,remarks,currency,fxRateUsed,gstSupplyType,placeOfSupply,items:[{productId,quantity,uom,unitPrice,discountAmount,taxRate,cgstRate,sgstRate,igstRate,cessRate,cessPerUnit,isFree}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/preview ()({customFields:{},shopId,orderDate,expectedDate,customerId,salesPersonId,remarks,currency,fxRateUsed,gstSupplyType,placeOfSupply,items:[{productId,quantity,uom,unitPrice,discountAmount,taxRate,cgstRate,sgstRate,igstRate,cessRate,cessPerUnit,isFree}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-orders/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-orders/preview/ ()({customFields:{},shopId,orderDate,expectedDate,customerId,salesPersonId,remarks,currency,fxRateUsed,gstSupplyType,placeOfSupply,items:[{productId,quantity,uom,unitPrice,discountAmount,taxRate,cgstRate,sgstRate,igstRate,cessRate,cessPerUnit,isFree}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations ()({shopId,customerId,quoteDate,validUntil,remarks,items:[{productId,quantity,uom,unitPrice,isFree}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations ()({shopId,customerId,quoteDate,validUntil,remarks,items:[{productId,quantity,uom,unitPrice,isFree}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/ ()({shopId,customerId,quoteDate,validUntil,remarks,items:[{productId,quantity,uom,unitPrice,isFree}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/id/accept
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/id/accept`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/id/accept/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/id/accept/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/id/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/id/cancel`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/id/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/id/cancel/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/id/convert-to-sales-order
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/id/convert-to-sales-order`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/id/convert-to-sales-order/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/id/convert-to-sales-order/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/id/resend
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/id/resend`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/id/resend/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/id/resend/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/id/send%3Fresend=resend
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/id/send (resend)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/id/send/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/id/send/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/preview ()({shopId,customerId,quoteDate,validUntil,remarks,items:[{productId,quantity,uom,unitPrice,isFree}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/preview ()({shopId,customerId,quoteDate,validUntil,remarks,items:[{productId,quantity,uom,unitPrice,isFree}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/sales-quotations/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/sales-quotations/preview/ ()({shopId,customerId,quoteDate,validUntil,remarks,items:[{productId,quantity,uom,unitPrice,isFree}],idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-log/test
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-log/test`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-log/test/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-log/test/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/preview ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/preview/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/domain/validate
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/domain/validate`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/domain/validate/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/domains/domain/validate/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/send-verification
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/send-verification`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/send-verification/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/send-verification/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp/test
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp/test ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp/test/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp/test/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp/verify-saved
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp/verify-saved`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp/verify-saved/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp/verify-saved/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/verify-otp
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/verify-otp ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/verify-otp/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/verify-otp/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/workspace-address/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions ()({manifest:{}})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/ ()({manifest:{}})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/disable
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/disable`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/disable/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/disable/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/enable
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/enable`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/enable/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/enable/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/rollback
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/rollback ()({version})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/rollback
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/rollback ()({version})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/rollback/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/rollback/ ()({version})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/uninstall
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/uninstall`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/uninstall/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/uninstall/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/upgrade
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/upgrade ()({manifest:{}})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/upgrade/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/extensionId/upgrade/ ()({manifest:{}})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/validate
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/validate ()({manifest:{}})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/extensions/validate/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/extensions/validate/ ()({manifest:{}})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/jobs/failures/id/retry
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/jobs/failures/id/retry`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/jobs/failures/id/retry/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/jobs/failures/id/retry/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops
  * Node Name: `http://127.0.0.1:3000/api/v1/shops ()({shopNumber,shopName,address,taxId,contactPerson,mobile,email,companyId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops
  * Node Name: `http://127.0.0.1:3000/api/v1/shops ()({shopNumber,shopName,address,taxId,contactPerson,mobile,email,companyId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/shops/
  * Node Name: `http://127.0.0.1:3000/api/v1/shops/ ()({shopNumber,shopName,address,taxId,contactPerson,mobile,email,companyId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-reposts/id/retry
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-reposts/id/retry`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-reposts/id/retry/
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-reposts/id/retry/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-reposts/run
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-reposts/run`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-reposts/run/
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-reposts/run/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-transfers
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-transfers ()({materialRequestId,fromShopId,toShopId,fromStorageLocationId,toStorageLocationId,transferDate,notes,idempotencyKey,items:[{productId,quantity,uom,serialNumbers:[]}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-transfers
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-transfers ()({materialRequestId,fromShopId,toShopId,fromStorageLocationId,toStorageLocationId,transferDate,notes,idempotencyKey,items:[{productId,quantity,uom,serialNumbers:[]}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-transfers/
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-transfers/ ()({materialRequestId,fromShopId,toShopId,fromStorageLocationId,toStorageLocationId,transferDate,notes,idempotencyKey,items:[{productId,quantity,uom,serialNumbers:[]}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-transfers/id/post
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-transfers/id/post ()({lines:[{itemId,serialNumbers:[]}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stock-transfers/id/post/
  * Node Name: `http://127.0.0.1:3000/api/v1/stock-transfers/id/post/ ()({lines:[{itemId,serialNumbers:[]}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes ()({countType,categoryFilter,productIds:[],assignedCounterIds:[],approvalAssigneeId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes ()({countType,categoryFilter,productIds:[],assignedCounterIds:[],approvalAssigneeId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/ ()({countType,categoryFilter,productIds:[],assignedCounterIds:[],approvalAssigneeId,remarks})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/id/approve
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/id/approve`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/id/approve/
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/id/approve/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/id/post
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/id/post`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/id/post/
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/id/post/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/id/reject
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/id/reject ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/id/reject/
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/id/reject/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/id/submit
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/id/submit`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/stocktakes/id/submit/
  * Node Name: `http://127.0.0.1:3000/api/v1/stocktakes/id/submit/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/storage-locations
  * Node Name: `http://127.0.0.1:3000/api/v1/storage-locations ()({shopId,code,name,description,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/storage-locations/
  * Node Name: `http://127.0.0.1:3000/api/v1/storage-locations/ ()({shopId,code,name,description,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings ()({shopId,closingDate,openingCash})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings/
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings/ ()({shopId,closingDate,openingCash})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings/id/approve
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings/id/approve`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings/id/approve/
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings/id/approve/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings/id/complete
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings/id/complete`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings/id/complete/
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings/id/complete/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings/id/reject
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings/id/reject ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings/id/reject/
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings/id/reject/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings/id/submit
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings/id/submit ()({actualCash,varianceReason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/store-closings/id/submit/
  * Node Name: `http://127.0.0.1:3000/api/v1/store-closings/id/submit/ ()({actualCash,varianceReason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills ()({billNumber,billDate,supplierId,dueDate,paymentTermsTemplateId,supplierInvoiceNumber,supplierInvoiceDate,remarks,reverseCharge,isImport,tdsSectionId,skipTds,currency,exchangeRate,idempotencyKey,shopId,items:[{description,accountId,quantity,uom,unitCost,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,itcEligible,serviceStartDate,serviceEndDate}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills ()({billNumber,billDate,supplierId,dueDate,paymentTermsTemplateId,supplierInvoiceNumber,supplierInvoiceDate,remarks,reverseCharge,isImport,tdsSectionId,skipTds,currency,exchangeRate,idempotencyKey,shopId,items:[{description,accountId,quantity,uom,unitCost,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,itcEligible,serviceStartDate,serviceEndDate}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/ ()({billNumber,billDate,supplierId,dueDate,paymentTermsTemplateId,supplierInvoiceNumber,supplierInvoiceDate,remarks,reverseCharge,isImport,tdsSectionId,skipTds,currency,exchangeRate,idempotencyKey,shopId,items:[{description,accountId,quantity,uom,unitCost,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,itcEligible,serviceStartDate,serviceEndDate}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId ()({billNumber,billDate,supplierId,dueDate,paymentTermsTemplateId,supplierInvoiceNumber,supplierInvoiceDate,remarks,reverseCharge,isImport,tdsSectionId,skipTds,currency,exchangeRate,idempotencyKey,lines:[{grItemId,unitCost,gstRate,cessRate,cessPerUnit,itcEligible}],lineCosts:[{grItemId,unitCost,gstRate,cessRate,cessPerUnit,itcEligible}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId ()({billNumber,billDate,supplierId,dueDate,paymentTermsTemplateId,supplierInvoiceNumber,supplierInvoiceDate,remarks,reverseCharge,isImport,tdsSectionId,skipTds,currency,exchangeRate,idempotencyKey,lines:[{grItemId,unitCost,gstRate,cessRate,cessPerUnit,itcEligible}],lineCosts:[{grItemId,unitCost,gstRate,cessRate,cessPerUnit,itcEligible}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId/ ()({billNumber,billDate,supplierId,dueDate,paymentTermsTemplateId,supplierInvoiceNumber,supplierInvoiceDate,remarks,reverseCharge,isImport,tdsSectionId,skipTds,currency,exchangeRate,idempotencyKey,lines:[{grItemId,unitCost,gstRate,cessRate,cessPerUnit,itcEligible}],lineCosts:[{grItemId,unitCost,gstRate,cessRate,cessPerUnit,itcEligible}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId/preview ()({billNumber,billDate,supplierId,dueDate,paymentTermsTemplateId,supplierInvoiceNumber,supplierInvoiceDate,remarks,reverseCharge,isImport,tdsSectionId,skipTds,currency,exchangeRate,idempotencyKey,lines:[{grItemId,unitCost,gstRate,cessRate,cessPerUnit,itcEligible}],lineCosts:[{grItemId,unitCost,gstRate,cessRate,cessPerUnit,itcEligible}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId/preview ()({billNumber,billDate,supplierId,dueDate,paymentTermsTemplateId,supplierInvoiceNumber,supplierInvoiceDate,remarks,reverseCharge,isImport,tdsSectionId,skipTds,currency,exchangeRate,idempotencyKey,lines:[{grItemId,unitCost,gstRate,cessRate,cessPerUnit,itcEligible}],lineCosts:[{grItemId,unitCost,gstRate,cessRate,cessPerUnit,itcEligible}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/from-gr/grId/preview/ ()({billNumber,billDate,supplierId,dueDate,paymentTermsTemplateId,supplierInvoiceNumber,supplierInvoiceDate,remarks,reverseCharge,isImport,tdsSectionId,skipTds,currency,exchangeRate,idempotencyKey,lines:[{grItemId,unitCost,gstRate,cessRate,cessPerUnit,itcEligible}],lineCosts:[{grItemId,unitCost,gstRate,cessRate,cessPerUnit,itcEligible}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/id/send%3Fresend=resend
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/id/send (resend)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/id/send/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/id/send/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/id/void
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/id/void ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/id/void/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/id/void/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/preview ()({billNumber,billDate,supplierId,dueDate,paymentTermsTemplateId,supplierInvoiceNumber,supplierInvoiceDate,remarks,reverseCharge,isImport,tdsSectionId,skipTds,currency,exchangeRate,idempotencyKey,shopId,items:[{description,accountId,quantity,uom,unitCost,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,itcEligible,serviceStartDate,serviceEndDate}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/preview
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/preview ()({billNumber,billDate,supplierId,dueDate,paymentTermsTemplateId,supplierInvoiceNumber,supplierInvoiceDate,remarks,reverseCharge,isImport,tdsSectionId,skipTds,currency,exchangeRate,idempotencyKey,shopId,items:[{description,accountId,quantity,uom,unitCost,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,itcEligible,serviceStartDate,serviceEndDate}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-bills/preview/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-bills/preview/ ()({billNumber,billDate,supplierId,dueDate,paymentTermsTemplateId,supplierInvoiceNumber,supplierInvoiceDate,remarks,reverseCharge,isImport,tdsSectionId,skipTds,currency,exchangeRate,idempotencyKey,shopId,items:[{description,accountId,quantity,uom,unitCost,discountAmount,gstRate,cessRate,cessPerUnit,hsnCode,itcEligible,serviceStartDate,serviceEndDate}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments ()({paymentNumber,paymentDate,supplierBillId,amount,method,exchangeRate,reference,remarks,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments ()({paymentNumber,paymentDate,supplierBillId,amount,method,exchangeRate,reference,remarks,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments/ ()({paymentNumber,paymentDate,supplierBillId,amount,method,exchangeRate,reference,remarks,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments/id/reverse
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments/id/reverse ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments/id/reverse/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments/id/reverse/ ()({reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments/id/send%3Fresend=resend
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments/id/send (resend)`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-payments/id/send/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-payments/id/send/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-portal/quotes
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-portal/quotes ()({token,leadTimeDays,notes,items:[{rfqItemId,unitPrice}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-portal/quotes
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-portal/quotes ()({token,leadTimeDays,notes,items:[{rfqItemId,unitPrice}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-portal/quotes/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-portal/quotes/ ()({token,leadTimeDays,notes,items:[{rfqItemId,unitPrice}]})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-portal/request-link
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-portal/request-link ()({email,rfqId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-portal/request-link
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-portal/request-link ()({email,rfqId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/supplier-portal/request-link/
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-portal/request-link/ ()({email,rfqId})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers ()({customFields:{},supplierCode,supplierName,companyId,taxId,vatNumber,tdsSectionId,rating,categories:[],contactPerson,email,phone,street,city,state,postalCode,country,paymentTerms,bankName,accountNumber,routingNumber,iban,isActive,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers ()({customFields:{},supplierCode,supplierName,companyId,taxId,vatNumber,tdsSectionId,rating,categories:[],contactPerson,email,phone,street,city,state,postalCode,country,paymentTerms,bankName,accountNumber,routingNumber,iban,isActive,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/ ()({customFields:{},supplierCode,supplierName,companyId,taxId,vatNumber,tdsSectionId,rating,categories:[],contactPerson,email,phone,street,city,state,postalCode,country,paymentTerms,bankName,accountNumber,routingNumber,iban,isActive,idempotencyKey})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/addresses
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/addresses ()({label,isBilling,isShipping,isDefaultShipping,line1,line2,city,state,postalCode,country,gstin,phone,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/addresses
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/addresses ()({label,isBilling,isShipping,isDefaultShipping,line1,line2,city,state,postalCode,country,gstin,phone,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/addresses/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/addresses/ ()({label,isBilling,isShipping,isDefaultShipping,line1,line2,city,state,postalCode,country,gstin,phone,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/contacts
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/contacts ()({name,designation,email,phone,isPrimary,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/contacts/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/contacts/ ()({name,designation,email,phone,isPrimary,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/request-deletion
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/request-deletion`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/suppliers/id/request-deletion/
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/id/request-deletion/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/id/activate
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/id/activate`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/id/activate/
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/id/activate/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/id/approve
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/id/approve`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/id/approve/
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/id/approve/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/id/end
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/id/end`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/id/end/
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/id/end/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/id/reject
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/id/reject ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/id/reject/
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/id/reject/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/id/revoke
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/id/revoke ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/support-sessions/id/revoke/
  * Node Name: `http://127.0.0.1:3000/api/v1/support-sessions/id/revoke/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/alerts/id/acknowledge
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/alerts/id/acknowledge`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/tenant-usage/alerts/id/acknowledge/
  * Node Name: `http://127.0.0.1:3000/api/v1/tenant-usage/alerts/id/acknowledge/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/uoms
  * Node Name: `http://127.0.0.1:3000/api/v1/uoms ()({code,name,wholeNumber})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/uoms/
  * Node Name: `http://127.0.0.1:3000/api/v1/uoms/ ()({code,name,wholeNumber})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/uoms/standard
  * Node Name: `http://127.0.0.1:3000/api/v1/uoms/standard`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/uoms/standard/
  * Node Name: `http://127.0.0.1:3000/api/v1/uoms/standard/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users
  * Node Name: `http://127.0.0.1:3000/api/v1/users ()({name,email,password,roleId,shopId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users
  * Node Name: `http://127.0.0.1:3000/api/v1/users ()({name,email,password,roleId,shopId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/
  * Node Name: `http://127.0.0.1:3000/api/v1/users/ ()({name,email,password,roleId,shopId,isActive})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/invite
  * Node Name: `http://127.0.0.1:3000/api/v1/users/invite ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/invite/
  * Node Name: `http://127.0.0.1:3000/api/v1/users/invite/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/webhooks/ses/events
  * Node Name: `http://127.0.0.1:3000/api/v1/webhooks/ses/events`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/webhooks/ses/events/
  * Node Name: `http://127.0.0.1:3000/api/v1/webhooks/ses/events/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/webhooks/ses/inbound
  * Node Name: `http://127.0.0.1:3000/api/v1/webhooks/ses/inbound`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/webhooks/ses/inbound/
  * Node Name: `http://127.0.0.1:3000/api/v1/webhooks/ses/inbound/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/checkout
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/checkout ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/checkout/
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/checkout/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/checkout/cancel
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/checkout/cancel`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/checkout/cancel/
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/checkout/cancel/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/payment/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/payment/verify ()({razorpay_order_id,razorpay_payment_id,razorpay_signature})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/payment/verify/
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/payment/verify/ ()({razorpay_order_id,razorpay_payment_id,razorpay_signature})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/trial/google
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/trial/google ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/trial/google/
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/trial/google/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/trial/start
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/trial/start ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/trial/start/
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/trial/start/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/trial/verified-phone
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/trial/verified-phone ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/trial/verified-phone/
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/trial/verified-phone/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/trial/verify
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/trial/verify ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/trial/verify/
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/trial/verify/ ()({})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/id/approve
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/id/approve`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/id/approve/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/id/approve/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/id/reject
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/id/reject`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/id/reject/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/actions/id/reject/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/draft
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/draft`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/draft/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/draft/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/escalation
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/escalation`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/escalation/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/escalation/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/summary
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/summary`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/assistant/summary/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/assistant/summary/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/features/feature
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/features/feature`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/features/feature/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/features/feature/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/policies
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/policies`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/policies/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/policies/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/policies/simulate
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/policies/simulate`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/policies/simulate/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/policies/simulate/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/simulate
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/simulate`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/simulate/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/simulate/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/clone
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/clone`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/clone/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/clone/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/publish
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/publish`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/publish/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/publish/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/validate
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/validate`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/validate/
  * Node Name: `http://127.0.0.1:3000/api/v1/workflow-engine/workflows/key/validate/`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/computeMetadata/v1/
  * Node Name: `http://127.0.0.1:3000/computeMetadata/v1/ ()({sourceAccountId,targetAccountId,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/latest/meta-data/
  * Node Name: `http://127.0.0.1:3000/latest/meta-data/ ()({sourceAccountId,targetAccountId,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/metadata/instance
  * Node Name: `http://127.0.0.1:3000/metadata/instance ()({sourceAccountId,targetAccountId,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/metadata/v1
  * Node Name: `http://127.0.0.1:3000/metadata/v1 ()({sourceAccountId,targetAccountId,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/opc/v1/instance/
  * Node Name: `http://127.0.0.1:3000/opc/v1/instance/ ()({sourceAccountId,targetAccountId,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/opc/v2/instance/
  * Node Name: `http://127.0.0.1:3000/opc/v2/instance/ ()({sourceAccountId,targetAccountId,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/openstack/latest/meta_data.json
  * Node Name: `http://127.0.0.1:3000/openstack/latest/meta_data.json ()({sourceAccountId,targetAccountId,reason})`
  * Method: `POST`
  * Parameter: ``
  * Attack: ``
  * Evidence: `404`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/credentials
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/credentials ()({provider,username,password})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/credentials/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/gst-portal/registrations/id/credentials/ ()({provider,username,password})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/id ()({entryType,postingDate,reference,remarks,lines:[{accountId,debit,credit,shopId,costCenterId,partyType,partyId,remarks}]})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/id ()({entryType,postingDate,reference,remarks,lines:[{accountId,debit,credit,shopId,costCenterId,partyType,partyId,remarks}]})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/journal-entries/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/journal-entries/id/ ()({entryType,postingDate,reference,remarks,lines:[{accountId,debit,credit,shopId,costCenterId,partyType,partyId,remarks}]})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/modes-of-payment/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/modes-of-payment/id ()({name,type,accountId,isActive})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/modes-of-payment/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/modes-of-payment/id/ ()({name,type,accountId,isActive})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/assignments
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/assignments ()({partyType,partyId,paymentTermsTemplateId})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/assignments/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/assignments/ ()({partyType,partyId,paymentTermsTemplateId})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/id ()({name,isActive,items:[{description,portionPercent,dueBasis,creditDays}]})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/id
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/id ()({name,isActive,items:[{description,portionPercent,dueBasis,creditDays}]})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/payment-terms/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/payment-terms/id/ ()({name,isActive,items:[{description,portionPercent,dueBasis,creditDays}]})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/16a
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/16a ()({supplierId,fiscalYear,quarter,certificateNumber,issuedOn,sentOn,remarks})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/16a
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/16a ()({supplierId,fiscalYear,quarter,certificateNumber,issuedOn,sentOn,remarks})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/accounting/tds/16a/
  * Node Name: `http://127.0.0.1:3000/api/v1/accounting/tds/16a/ ()({supplierId,fiscalYear,quarter,certificateNumber,issuedOn,sentOn,remarks})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts/notification-config
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts/notification-config ()({groups:[{id,title,moduleTags:[],rules:[{id,title,notifyTo,severity,channels:[]}]}],version})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts/notification-config
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts/notification-config ()({groups:[{id,title,moduleTags:[],rules:[{id,title,notifyTo,severity,channels:[]}]}],version})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/alerts/notification-config/
  * Node Name: `http://127.0.0.1:3000/api/v1/alerts/notification-config/ ()({groups:[{id,title,moduleTags:[],rules:[{id,title,notifyTo,severity,channels:[]}]}],version})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/session-policy
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/session-policy ()({idleTimeoutHours,maxSessionsPerUser})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/auth/session-policy/
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/session-policy/ ()({idleTimeoutHours,maxSessionsPerUser})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/schedule
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/schedule ()({frequency,keep})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/backups/schedule/
  * Node Name: `http://127.0.0.1:3000/api/v1/backups/schedule/ ()({frequency,keep})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/company-settings/key
  * Node Name: `http://127.0.0.1:3000/api/v1/company-settings/key ()({value})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/company-settings/key/
  * Node Name: `http://127.0.0.1:3000/api/v1/company-settings/key/ ()({value})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id/credit-limit
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id/credit-limit ()({creditLimit})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/customers/id/credit-limit/
  * Node Name: `http://127.0.0.1:3000/api/v1/customers/id/credit-limit/ ()({creditLimit})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/layout/draft
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/layout/draft`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/layout/draft/
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/layout/draft/`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/layout/preferences
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/layout/preferences`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/dashboard/layout/preferences/
  * Node Name: `http://127.0.0.1:3000/api/v1/dashboard/layout/preferences/`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/kind/draft%3FshopId=shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/kind/draft (shopId)`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/document-designs/kind/draft/
  * Node Name: `http://127.0.0.1:3000/api/v1/document-designs/kind/draft/`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id ()({revision,data:{}})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/extensions/extensionId/entities/entityKey/records/id/ ()({revision,data:{}})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/mapping
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/mapping ()({"mapping":"{"sku":0,"name":1}","profileName":"John Doe","defaultShopId":"John Doe","effectiveDate":"John Doe"})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/imports/id/mapping/
  * Node Name: `http://127.0.0.1:3000/api/v1/imports/id/mapping/ ()({"mapping":"{"sku":0,"name":1}","profileName":"John Doe","defaultShopId":"John Doe","effectiveDate":"John Doe"})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `400`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/connections/ZAP/ ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/secrets/ZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/secrets/ZAP ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/secrets/ZAP/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/secrets/ZAP/ ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/
  * Node Name: `http://127.0.0.1:3000/api/v1/integrations/syncs/ZAP/ ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs/id
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs/id ()({shopId,voucherDate,allocation,notes,receiptIds:[],charges:[{description,amount,accountId}]})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs/id
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs/id ()({shopId,voucherDate,allocation,notes,receiptIds:[],charges:[{description,amount,accountId}]})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/landed-costs/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/landed-costs/id/ ()({shopId,voucherDate,allocation,notes,receiptIds:[],charges:[{description,amount,accountId}]})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/id
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/id ()({shopId,purpose,requiredBy,notes,items:[{productId,quantity,notes}],idempotencyKey})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/id
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/id ()({shopId,purpose,requiredBy,notes,items:[{productId,quantity,notes}],idempotencyKey})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/material-requests/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/material-requests/id/ ()({shopId,purpose,requiredBy,notes,items:[{productId,quantity,notes}],idempotencyKey})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/preferences/scope
  * Node Name: `http://127.0.0.1:3000/api/v1/me/preferences/scope`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/me/preferences/scope/
  * Node Name: `http://127.0.0.1:3000/api/v1/me/preferences/scope/`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/preferences/my
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/preferences/my ()({grCreated,grApproved,grRejected,poApprovalRequired,poApproved,poRejected,lowStockAlert,transferCompleted,inventoryAdjustment,loginAlert,deviceAlert,pushEnabled,emailEnabled})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/preferences/my/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/preferences/my/ ()({grCreated,grApproved,grRejected,poApprovalRequired,poApproved,poRejected,lowStockAlert,transferCompleted,inventoryAdjustment,loginAlert,deviceAlert,pushEnabled,emailEnabled})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/preferences/userId
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/preferences/userId ()({grCreated,grApproved,grRejected,poApprovalRequired,poApproved,poRejected,lowStockAlert,transferCompleted,inventoryAdjustment,loginAlert,deviceAlert,pushEnabled,emailEnabled})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/notifications/preferences/userId/
  * Node Name: `http://127.0.0.1:3000/api/v1/notifications/preferences/userId/ ()({grCreated,grApproved,grRejected,poApprovalRequired,poApproved,poRejected,lowStockAlert,transferCompleted,inventoryAdjustment,loginAlert,deviceAlert,pushEnabled,emailEnabled})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/config/modules/key
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/config/modules/key ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/config/modules/key/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/config/modules/key/ ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/profile
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/profile ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/profile/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/profile/ ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/step
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/step ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/onboarding/step/
  * Node Name: `http://127.0.0.1:3000/api/v1/onboarding/step/ ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alert-policy
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alert-policy`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alert-policy/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/alert-policy/`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/quotas
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/quotas`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/quotas/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/quotas/`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/rate-policy
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/rate-policy`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/rate-policy/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenant-usage/companyId/rate-policy/`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/modules/key
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/modules/key ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/modules/key/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/modules/key/ ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/modules/key
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/modules/key ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/modules/key/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/draft/shops/shopId/modules/key/ ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/features/feature
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/features/feature`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/features/feature/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/features/feature/`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/id
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/id`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/id/`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/order
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/order`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/order/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/policies/order/`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/
  * Node Name: `http://127.0.0.1:3000/api/v1/platform/tenants/companyId/workflows/id/`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/id/items
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/id/items ()({items:[{productId,uom,rate,validFrom,validUpto}]})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/id/items
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/id/items ()({items:[{productId,uom,rate,validFrom,validUpto}]})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/pricing/price-lists/id/items/
  * Node Name: `http://127.0.0.1:3000/api/v1/pricing/price-lists/id/items/ ()({items:[{productId,uom,rate,validFrom,validUpto}]})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `429`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/productId/units
  * Node Name: `http://127.0.0.1:3000/api/v1/products/productId/units ()({units:[{uomId,factor,isPurchaseDefault,isSalesDefault}]})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/products/productId/units/
  * Node Name: `http://127.0.0.1:3000/api/v1/products/productId/units/ ()({units:[{uomId,factor,isPurchaseDefault,isSalesDefault}]})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/regional-settings
  * Node Name: `http://127.0.0.1:3000/api/v1/regional-settings ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/regional-settings/
  * Node Name: `http://127.0.0.1:3000/api/v1/regional-settings/ ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/document-series
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/document-series ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/document-series/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/document-series/ ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/document-series/shops/shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/document-series/shops/shopId ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/document-series/shops/shopId/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/document-series/shops/shopId/ ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/ ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/senders/id/smtp/ ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/shops/shopId
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/shops/shopId ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/settings/email-notifications/shops/shopId/
  * Node Name: `http://127.0.0.1:3000/api/v1/settings/email-notifications/shops/shopId/ ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/id/shop-access
  * Node Name: `http://127.0.0.1:3000/api/v1/users/id/shop-access ()({grants:[{shopId,role}]})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/users/id/shop-access/
  * Node Name: `http://127.0.0.1:3000/api/v1/users/id/shop-access/ ()({grants:[{shopId,role}]})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/profile
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/profile ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``
* URL: http://127.0.0.1:3000/api/v1/welcome/profile/
  * Node Name: `http://127.0.0.1:3000/api/v1/welcome/profile/ ()({})`
  * Method: `PUT`
  * Parameter: ``
  * Attack: ``
  * Evidence: `401`
  * Other Info: ``


Instances: 3533

### Solution



### Reference



#### CWE Id: [ 388 ](https://cwe.mitre.org/data/definitions/388.html)


#### WASC Id: 20

#### Source ID: 4

### [ Authentication Request Identified ](https://www.zaproxy.org/docs/alerts/10111/)



##### Informational (Low)

### Description

The given request has been identified as an authentication request. The 'Other Info' field contains a set of key=value lines which identify any relevant fields. If the request is in a context which has an Authentication Method set to "Auto-Detect" then this rule will change the authentication to match the request identified.

* URL: http://127.0.0.1:3000/api/v1/auth/password-reset/otp/complete
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/password-reset/otp/complete ()({email,otp,newPassword,turnstileToken})`
  * Method: `POST`
  * Parameter: `email`
  * Attack: ``
  * Evidence: `newPassword`
  * Other Info: `userParam=email
userValue=zaproxy@example.com
passwordParam=newPassword`
* URL: http://127.0.0.1:3000/api/v1/users
  * Node Name: `http://127.0.0.1:3000/api/v1/users ()({name,email,password,roleId,shopId,isActive})`
  * Method: `POST`
  * Parameter: `email`
  * Attack: ``
  * Evidence: `password`
  * Other Info: `userParam=email
userValue=zaproxy@example.com
passwordParam=password`
* URL: http://127.0.0.1:3000/api/v1/auth/login
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/login ()({email,password,companyCode,deviceName})`
  * Method: `POST`
  * Parameter: `email`
  * Attack: ``
  * Evidence: `password`
  * Other Info: `userParam=email
userValue=zaproxy@example.com
passwordParam=password`
* URL: http://127.0.0.1:3000/api/v1/auth/mobile/login
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/mobile/login ()({email,password,companyCode,deviceName})`
  * Method: `POST`
  * Parameter: `email`
  * Attack: ``
  * Evidence: `password`
  * Other Info: `userParam=email
userValue=zaproxy@example.com
passwordParam=password`


Instances: 4

### Solution

This is an informational alert rather than a vulnerability and so there is nothing to fix.

### Reference


* [ https://www.zaproxy.org/docs/desktop/addons/authentication-helper/auth-req-id/ ](https://www.zaproxy.org/docs/desktop/addons/authentication-helper/auth-req-id/)



#### Source ID: 3

### [ Information Disclosure - Sensitive Information in URL ](https://www.zaproxy.org/docs/alerts/10024/)



##### Informational (Medium)

### Description

The request appeared to contain sensitive information leaked in the URL. This can violate PCI and most organizational compliance policies. You can configure the list of strings for this check to add or remove values specific to your environment.

* URL: http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/webhook%3Fhub.mode=hub.mode&hub.verify_token=hub.verify_token&hub.challenge=hub.challenge
  * Node Name: `http://127.0.0.1:3000/api/v1/agent-platform/whatsapp/webhook (hub.challenge,hub.mode,hub.verify_token)`
  * Method: `GET`
  * Parameter: `hub.verify_token`
  * Attack: ``
  * Evidence: `hub.verify_token`
  * Other Info: `The URL contains potentially sensitive information. The following string was found via the pattern: token
hub.verify_token`
* URL: http://127.0.0.1:3000/api/v1/audit%3FsortOrder=asc&sortBy=createdAt&ipAddress=ipAddress&endDate=endDate&startDate=startDate&userId=userId&entityId=entityId&entityType=entityType&action=action&limit=20&page=1
  * Node Name: `http://127.0.0.1:3000/api/v1/audit (action,endDate,entityId,entityType,ipAddress,limit,page,sortBy,sortOrder,startDate,userId)`
  * Method: `GET`
  * Parameter: `userId`
  * Attack: ``
  * Evidence: `userId`
  * Other Info: `The URL contains potentially sensitive information. The following string was found via the pattern: user
userId`
* URL: http://127.0.0.1:3000/api/v1/audit/export/csv%3FuserId=userId&entityId=entityId&entityType=entityType&action=action
  * Node Name: `http://127.0.0.1:3000/api/v1/audit/export/csv (action,entityId,entityType,userId)`
  * Method: `GET`
  * Parameter: `userId`
  * Attack: ``
  * Evidence: `userId`
  * Other Info: `The URL contains potentially sensitive information. The following string was found via the pattern: user
userId`
* URL: http://127.0.0.1:3000/api/v1/supplier-portal/session%3Ftoken=token
  * Node Name: `http://127.0.0.1:3000/api/v1/supplier-portal/session (token)`
  * Method: `GET`
  * Parameter: `token`
  * Attack: ``
  * Evidence: `token`
  * Other Info: `The URL contains potentially sensitive information. The following string was found via the pattern: token
token`
* URL: http://127.0.0.1:3000/api/v1/suppliers/confirm-deletion%3Ftoken=token
  * Node Name: `http://127.0.0.1:3000/api/v1/suppliers/confirm-deletion (token)`
  * Method: `GET`
  * Parameter: `token`
  * Attack: ``
  * Evidence: `token`
  * Other Info: `The URL contains potentially sensitive information. The following string was found via the pattern: token
token`


Instances: 5

### Solution

Do not pass sensitive information in URIs.

### Reference



#### CWE Id: [ 598 ](https://cwe.mitre.org/data/definitions/598.html)


#### WASC Id: 13

#### Source ID: 3

### [ Session Management Response Identified ](https://www.zaproxy.org/docs/alerts/10112/)



##### Informational (Medium)

### Description

The given response has been identified as containing a session management token. The 'Other Info' field contains a set of header tokens that can be used in the Header Based Session Management Method. If the request is in a context which has a Session Management Method set to "Auto-Detect" then this rule will change the session management to use the tokens identified.

* URL: http://127.0.0.1:3000/api/v1/auth/onboarding/configuration
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/onboarding/configuration`
  * Method: `GET`
  * Parameter: `csrf_token`
  * Attack: ``
  * Evidence: `csrf_token`
  * Other Info: `cookie:csrf_token`
* URL: http://127.0.0.1:3000/api/v1/auth/cookies/functional/clear
  * Node Name: `http://127.0.0.1:3000/api/v1/auth/cookies/functional/clear`
  * Method: `POST`
  * Parameter: `remember_me`
  * Attack: ``
  * Evidence: `remember_me`
  * Other Info: `cookie:remember_me`


Instances: 2

### Solution

This is an informational alert rather than a vulnerability and so there is nothing to fix.

### Reference


* [ https://www.zaproxy.org/docs/desktop/addons/authentication-helper/session-mgmt-id/ ](https://www.zaproxy.org/docs/desktop/addons/authentication-helper/session-mgmt-id/)



#### Source ID: 3


